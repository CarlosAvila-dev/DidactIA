const { GoogleGenAI, Type } = require('@google/genai');
const { registrarErrorSeguro } = require('../security/sanitizers');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const DEFAULT_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_FALLBACK_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-flash-lite-latest',
  'gemini-flash-latest'
];
const PER_ATTEMPT_TIMEOUT_MS = Number(process.env.GEMINI_ATTEMPT_TIMEOUT_MS || 18000);

// Caché en memoria de compatibilidad de thinkingConfig por modelo (evita 400 repetidos)
const modelosConThinkingLevelMinimal = new Set();
const modelosSinThinkingConfig = new Set();

function obtenerModeloPrincipal() {
  return (process.env.GEMINI_MODEL || DEFAULT_PRIMARY_MODEL).trim();
}

function obtenerCadenaModelos() {
  const primario = obtenerModeloPrincipal();
  const extrasEnv = process.env.GEMINI_FALLBACK_MODELS
    ? process.env.GEMINI_FALLBACK_MODELS.split(',').map((m) => m.trim()).filter(Boolean)
    : DEFAULT_FALLBACK_CHAIN;

  return Array.from(new Set([primario, ...extrasEnv]));
}

/**
 * Construye thinkingConfig con thinkingBudget: 0 en conversación por defecto.
 * Si un endpoint Gemini 3.5+ requiere thinkingLevel: 'MINIMAL' en lugar de thinkingBudget: 0,
 * el motor adapta y memoriza automáticamente la variante compatible sin fallar.
 */
function construirThinkingConfig(model, thinkingBudget = 0) {
  if (thinkingBudget === null || thinkingBudget === undefined) return undefined;
  if (modelosSinThinkingConfig.has(model)) return undefined;
  if (thinkingBudget === 0 && modelosConThinkingLevelMinimal.has(model)) {
    return { thinkingLevel: 'MINIMAL' };
  }
  return { thinkingBudget };
}

function esErrorArgumentoInvalido(err) {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || '');
  return status === 400 || msg.includes('INVALID_ARGUMENT') || msg.includes('"code": 400') || msg.includes('"code":400');
}

function esErrorPicoDemandaORespaldo(err) {
  const status = Number(err?.status || err?.code || 0);
  const name = String(err?.name || '').toUpperCase();
  const msg = String(err?.message || '').toUpperCase();
  if ([404, 408, 429, 500, 502, 503, 504].includes(status)) return true;
  if (name.includes('TIMEOUT') || name.includes('ABORT')) return true;
  return (
    msg.includes('UNAVAILABLE') ||
    msg.includes('HIGH DEMAND') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('QUOTA') ||
    msg.includes('RATE LIMIT') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('NO LONGER AVAILABLE') ||
    msg.includes('INTERNAL') ||
    msg.includes('FETCH FAILED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ABORTED') ||
    msg.includes('TIMED OUT') ||
    msg.includes('TIMEOUT')
  );
}

function esperarMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ejecuta una llamada con un modelo específico adaptando automáticamente thinkingConfig
 * si el endpoint rechaza thinkingBudget: 0 con 400 INVALID_ARGUMENT.
 */
async function invocarConAdaptacionThinking(model, baseConfig, fnInvocacion) {
  const thinkingBudget =
    baseConfig.thinkingBudget !== undefined ? baseConfig.thinkingBudget : 0;

  const prepararConfig = () => {
    const cfg = {
      ...baseConfig,
      abortSignal: AbortSignal.timeout(PER_ATTEMPT_TIMEOUT_MS)
    };
    delete cfg.thinkingBudget;
    const tc = construirThinkingConfig(model, thinkingBudget);
    if (tc) {
      cfg.thinkingConfig = tc;
    } else {
      delete cfg.thinkingConfig;
    }
    return cfg;
  };

  try {
    return await fnInvocacion(prepararConfig());
  } catch (err) {
    if (esErrorArgumentoInvalido(err) && thinkingBudget === 0) {
      if (!modelosConThinkingLevelMinimal.has(model)) {
        modelosConThinkingLevelMinimal.add(model);
        try {
          return await fnInvocacion(prepararConfig());
        } catch (err2) {
          if (esErrorArgumentoInvalido(err2) && !modelosSinThinkingConfig.has(model)) {
            modelosSinThinkingConfig.add(model);
            return await fnInvocacion(prepararConfig());
          }
          throw err2;
        }
      } else if (!modelosSinThinkingConfig.has(model)) {
        modelosSinThinkingConfig.add(model);
        return await fnInvocacion(prepararConfig());
      }
    }
    throw err;
  }
}

/**
 * Generación estructurada / multimodal (JSON o texto) con respaldo automático entre modelos
 * ante picos de demanda (503/429) o indisponibilidad.
 */
async function generarContenidoConRespaldo({
  contents,
  config = {},
  thinkingBudget = 0,
  modelosPreferidos = null
}) {
  const cadena = modelosPreferidos || obtenerCadenaModelos();
  let ultimoError = null;

  for (let idx = 0; idx < cadena.length; idx++) {
    const model = cadena[idx];
    try {
      const response = await invocarConAdaptacionThinking(
        model,
        { ...config, thinkingBudget },
        (cfgFinal) =>
          ai.models.generateContent({
            model,
            contents,
            config: cfgFinal
          })
      );
      return {
        text: response.text || '',
        model,
        respaldo_usado: idx > 0,
        raw: response
      };
    } catch (err) {
      ultimoError = err;
      registrarErrorSeguro(`Fallo modelo ${model} (intento ${idx + 1}/${cadena.length})`, err);

      if (!esErrorPicoDemandaORespaldo(err)) {
        throw err;
      }

      // Breve backoff con jitter antes de saltar al modelo de respaldo
      const delay = Math.min(200 * (idx + 1) + Math.floor(Math.random() * 150), 900);
      await esperarMs(delay);
    }
  }

  throw ultimoError || new Error('Todos los modelos de IA están experimentando alta demanda.');
}

/**
 * Fallback de último recurso hacia Claude si todos los modelos Gemini están saturados
 * y existe ANTHROPIC_API_KEY configurada.
 */
async function fallbackClaudeTexto({ systemInstruction, historialTexto, notaTools = '' }) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return null;
  }

  const messages = historialTexto.map((m) => ({
    role: m.rol === 'user' ? 'user' : 'assistant',
    content: m.contenido
  }));

  if (notaTools && messages.length > 0) {
    messages[messages.length - 1] = {
      ...messages[messages.length - 1],
      content: `${messages[messages.length - 1].content}\n\n${notaTools}`
    };
  }

  const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: 'claude-3-5-haiku-latest',
      max_tokens: 2048,
      system: systemInstruction,
      messages
    })
  });

  if (!claudeRes.ok) {
    throw new Error(`Fallback Claude falló con código ${claudeRes.status}`);
  }

  const data = await claudeRes.json();
  return data.content?.[0]?.text || '';
}

/**
 * Motor de Streaming SSE Híbrido para el Agente Copiloto (Profe Vero):
 * - Usa process.env.GEMINI_MODEL ('gemini-3.5-flash-lite') con thinkingBudget: 0
 * - Emite texto en vivo (onChunk) y soporta Function Calling nativo (tool_event)
 *   preservando thoughtSignature en el mismo modelo o sintetizando contexto limpio
 *   si ocurre un pico de demanda 503 a mitad del turno de respuesta.
 */
async function ejecutarStreamCopilotoConRespaldo({
  contents,
  historialPlano = [],
  systemInstruction,
  tools = [],
  temperature = 0.7,
  ejecutarTool,
  onChunk
}) {
  const cadena = obtenerCadenaModelos();
  let textoEmitidoTotal = '';
  let modeloUsadoPaso1 = null;
  let modelPartsPaso1 = [];
  let fnCallsPaso1 = [];
  let errorPaso1 = null;

  // PASO 1: Streaming inicial (puede emitir texto directo, tool calls, o ambos)
  for (let idx = 0; idx < cadena.length; idx++) {
    const model = cadena[idx];
    let emitioEnIntento = false;
    modelPartsPaso1 = [];
    fnCallsPaso1 = [];

    try {
      const stream = await invocarConAdaptacionThinking(
        model,
        {
          systemInstruction,
          temperature,
          thinkingBudget: 0,
          ...(tools.length > 0 ? { tools } : {})
        },
        (cfgFinal) =>
          ai.models.generateContentStream({
            model,
            contents,
            config: cfgFinal
          })
      );

      for await (const chunk of stream) {
        const parts = chunk.candidates?.[0]?.content?.parts || [];
        for (const part of parts) {
          modelPartsPaso1.push(part);
          if (part.functionCall) {
            fnCallsPaso1.push(part.functionCall);
            emitioEnIntento = true;
          }
          if (part.text && !part.thought) {
            emitioEnIntento = true;
            textoEmitidoTotal += part.text;
            onChunk(part.text);
          }
        }
      }

      modeloUsadoPaso1 = model;
      errorPaso1 = null;
      break;
    } catch (err) {
      errorPaso1 = err;
      registrarErrorSeguro(`Copiloto Paso 1 falló en ${model}`, err);

      if (emitioEnIntento || !esErrorPicoDemandaORespaldo(err)) {
        break;
      }

      await esperarMs(220 * (idx + 1));
    }
  }

  // Si todos los modelos Gemini fallaron en Paso 1 sin emitir nada, intentar Claude si existe API key
  if (!modeloUsadoPaso1 && errorPaso1) {
    const textoClaude = await fallbackClaudeTexto({
      systemInstruction,
      historialTexto: historialPlano
    });
    if (textoClaude) {
      textoEmitidoTotal += textoClaude;
      onChunk(textoClaude);
      return {
        textoCompleto: textoEmitidoTotal,
        modeloFinal: 'claude-3-5-haiku-latest',
        toolResults: []
      };
    }
    throw errorPaso1;
  }

  // Ejecutar herramientas si el modelo decidió actualizar la Hoja Guiada, sugerir YouTube o marcar bloque listo
  const toolResults = [];
  if (fnCallsPaso1.length > 0 && typeof ejecutarTool === 'function') {
    for (const fc of fnCallsPaso1) {
      const resultado = await ejecutarTool(fc);
      toolResults.push({
        id: fc.id,
        name: fc.name,
        args: fc.args || {},
        response: resultado
      });
    }
  }

  // PASO 2: Si hubo llamadas a herramientas y el modelo aún no redactó su mensaje conversacional completo,
  // continuar el turno en streaming para que Profe Vero responda con calidez natural.
  if (fnCallsPaso1.length > 0 && !textoEmitidoTotal.trim()) {
    const fnResponseParts = toolResults.map((tr) => ({
      functionResponse: {
        id: tr.id,
        name: tr.name,
        response: tr.response || { ok: true }
      }
    }));

    const resumenInternoTools = `[Contexto interno del sistema: Ya ejecutaste en segundo plano estas actualizaciones en la Hoja Guiada: ${JSON.stringify(
      toolResults.map((t) => ({ accion: t.name, datos: t.args }))
    )}. Ahora responde directamente a la maestra como Profe Vero de forma cálida, natural y breve, sin mencionar nombres internos de funciones.]`;

    // Ordenar cadena priorizando el mismo modelo del Paso 1 (para usar thoughtSignature nativo)
    const cadenaPaso2 = [
      modeloUsadoPaso1,
      ...cadena.filter((m) => m !== modeloUsadoPaso1)
    ];

    let exitoPaso2 = false;
    let errorPaso2 = null;

    for (let idx = 0; idx < cadenaPaso2.length; idx++) {
      const model = cadenaPaso2[idx];
      const esMismoModelo = model === modeloUsadoPaso1;
      let emitioPaso2 = false;

      // Si es el mismo modelo, enviamos modelPartsPaso1 intactos (con thoughtSignature).
      // Si es un modelo de respaldo por pico 503, enviamos contexto sintético limpio sin firma cruzada.
      const contentsPaso2 = esMismoModelo
        ? [
            ...contents,
            { role: 'model', parts: modelPartsPaso1 },
            { role: 'user', parts: fnResponseParts }
          ]
        : [
            ...contents,
            { role: 'user', parts: [{ text: resumenInternoTools }] }
          ];

      const cfgPaso2 = esMismoModelo
        ? {
            systemInstruction,
            temperature,
            thinkingBudget: 0,
            tools,
            toolConfig: { functionCallingConfig: { mode: 'NONE' } }
          }
        : {
            systemInstruction,
            temperature,
            thinkingBudget: 0
          };

      try {
        const stream2 = await invocarConAdaptacionThinking(model, cfgPaso2, (cfgFinal) =>
          ai.models.generateContentStream({
            model,
            contents: contentsPaso2,
            config: cfgFinal
          })
        );

        for await (const chunk of stream2) {
          const parts = chunk.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if (part.text && !part.thought) {
              emitioPaso2 = true;
              textoEmitidoTotal += part.text;
              onChunk(part.text);
            }
          }
        }

        exitoPaso2 = true;
        modeloUsadoPaso1 = model;
        break;
      } catch (err) {
        errorPaso2 = err;
        registrarErrorSeguro(`Copiloto Paso 2 falló en ${model}`, err);
        if (emitioPaso2) {
          exitoPaso2 = true;
          break;
        }
        await esperarMs(220 * (idx + 1));
      }
    }

    if (!exitoPaso2 && !textoEmitidoTotal.trim()) {
      const textoClaude = await fallbackClaudeTexto({
        systemInstruction,
        historialTexto: historialPlano,
        notaTools: resumenInternoTools
      }).catch(() => null);

      if (textoClaude) {
        textoEmitidoTotal += textoClaude;
        onChunk(textoClaude);
      } else if (errorPaso2) {
        registrarErrorSeguro('Copiloto Paso 2 agotó respaldos, usando confirmación cálida local', errorPaso2);
      }
    }
  }

  return {
    textoCompleto: textoEmitidoTotal,
    modeloFinal: modeloUsadoPaso1 || obtenerModeloPrincipal(),
    toolResults
  };
}

module.exports = {
  ai,
  Type,
  obtenerModeloPrincipal,
  obtenerCadenaModelos,
  generarContenidoConRespaldo,
  ejecutarStreamCopilotoConRespaldo
};
