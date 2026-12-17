const Docxtemplater = require('docxtemplater');
const ExcelJS = require('exceljs');
const {
  Document,
  Packer,
  Paragraph,
  Table,
  TableRow,
  TableCell,
  TextRun,
  WidthType,
  BorderStyle,
  AlignmentType,
  ShadingType,
  PageBreak
} = require('docx');
const { abrirZipSeguro } = require('../security/sanitizers');

// Símbolos Unicode deterministas y seguros para impresión (cero rasterización SVG/PNG)
const SIMBOLOS_TARJETAS_UNICODE = ['★', '●', '▲', '♥'];

const COLOR_GRAFITO = '37414A';
const COLOR_CREMA = 'F6F2EA';
const COLOR_TERRACOTA = 'E86A33';
const COLOR_VERDE = '76B82A';
const COLOR_BORDE_SUAVE = 'CBD5E1';

/**
 * Rellena en memoria una plantilla subida por el docente (.docx o .xlsx) y devuelve Buffer.
 */
async function renderizarPlantillaUsuarioEnMemoria(plantilla, templateBuffer, datosConfirmados) {
  const ext = plantilla.tipo_archivo;

  if (ext === 'docx') {
    const zip = abrirZipSeguro(templateBuffer);
    const doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => ''
    });
    doc.render(datosConfirmados);
    const bufferFinal = doc.getZip().generate({ type: 'nodebuffer' });
    return {
      buffer: bufferFinal,
      ext: 'docx',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  }

  if (ext === 'xlsx') {
    abrirZipSeguro(templateBuffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(templateBuffer);
    const sheet = workbook.worksheets[0];

    Object.entries(plantilla.esquema_campos || {}).forEach(([llave, meta]) => {
      const coord = typeof meta === 'object' ? meta.coordenada : meta;
      if (coord && datosConfirmados[llave] !== undefined) {
        const cell = sheet.getCell(coord);
        cell.value = String(datosConfirmados[llave] ?? '');
        cell.alignment = { wrapText: true, vertical: 'top' };
      }
    });

    const outBuffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(outBuffer),
      ext: 'xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    };
  }

  throw new Error(`Formato de plantilla no soportado para ensamblado: ${ext}`);
}

function crearParrafosMultilinea(texto, opcionesRun = {}) {
  const lineas = String(texto || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lineas.length === 0) {
    return [new Paragraph({ children: [new TextRun({ text: ' ', size: 20, ...opcionesRun })] })];
  }

  return lineas.map(
    (linea) =>
      new Paragraph({
        spacing: { after: 100 },
        children: [new TextRun({ text: linea, size: 21, color: COLOR_GRAFITO, ...opcionesRun })]
      })
  );
}

/**
 * Normaliza la entrada del Cuadernillo de Anexos aceptando tanto un arreglo estructurado `bloques`
 * como campos planos editados desde el Modal de Vista Previa (<textarea>).
 */
function normalizarBloquesAnexos(datos = {}) {
  if (Array.isArray(datos.bloques) && datos.bloques.length > 0) {
    return datos.bloques;
  }

  // Si bloques viene serializado como JSON string en algún campo
  if (typeof datos.bloques_json === 'string') {
    try {
      const parsed = JSON.parse(datos.bloques_json);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // continuar con mapeo de campos planos
    }
  }

  const bloques = [];

  // 1. Bloque ficha_trabajo
  bloques.push({
    tipo: 'ficha_trabajo',
    titulo: datos.ficha_trabajo_titulo || 'Actividad Imprimible de Aprendizaje',
    pda_vinculado: datos.pda_referencia || datos.encuadre_pda || '',
    instrucciones:
      datos.ficha_trabajo_instrucciones ||
      'Lee con atención cada indicación, resuelve los ejercicios y comparte tus respuestas con tu equipo.',
    ejercicios: String(
      datos.ficha_trabajo_ejercicios ||
        '1. Explica con tus propias palabras qué aprendimos hoy.\n2. Escribe dos ejemplos relacionados con tu comunidad.\n3. Registra tus conclusiones.'
    )
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  });

  // 2. Bloque recortable_tarjetas
  const tarjetasRaw = String(
    datos.recortable_tarjetas_items ||
      '★ Concepto clave 1 | Definición o ejemplo práctico\n● Concepto clave 2 | Aplicación en el aula\n▲ Reto de equipo | Pregunta detonadora\n♥ Reflexión comunitaria | Conexión con la familia'
  )
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const tarjetas = tarjetasRaw.map((linea, idx) => {
    const partes = linea.split('|').map((p) => p.trim());
    const simboloDefault = SIMBOLOS_TARJETAS_UNICODE[idx % SIMBOLOS_TARJETAS_UNICODE.length];
    const tieneSimbolo = SIMBOLOS_TARJETAS_UNICODE.some((sim) => partes[0]?.startsWith(sim));
    const simbolo = tieneSimbolo ? partes[0][0] : simboloDefault;
    const tituloTarjeta = tieneSimbolo ? partes[0].slice(1).trim() : partes[0] || `Tarjeta ${idx + 1}`;
    return {
      simbolo,
      titulo: tituloTarjeta,
      contenido: partes.slice(1).join(' — ') || 'Recorta y clasifica según la indicación docente.'
    };
  });

  bloques.push({
    tipo: 'recortable_tarjetas',
    titulo: datos.recortable_tarjetas_titulo || 'Tarjetas Didácticas Recortables',
    dinamica:
      datos.recortable_tarjetas_dinamica ||
      'Recorta cada tarjeta siguiendo la línea punteada y agrúpalas por su símbolo (★, ●, ▲, ♥) o relación temática.',
    tarjetas
  });

  // 3. Bloque marco_visual_externo
  bloques.push({
    tipo: 'marco_visual_externo',
    titulo: datos.marco_visual_titulo || 'Observación Visual y Registro Gráfico',
    consigna_alumno:
      datos.marco_visual_consigna ||
      'Observa el recurso proyectado o impreso por tu docente y realiza en el marco tu representación, esquema o pegado de recorte.',
    termino_busqueda_grafica:
      datos.marco_visual_busqueda_pinterest ||
      'lámina educativa imprimible primaria SEP esquema para colorear',
    referencia_youtube:
      datos.marco_visual_busqueda_youtube ||
      'video educativo corto niños explicación Nueva Escuela Mexicana',
    preguntas_cierre: String(
      datos.marco_visual_preguntas ||
        '¿Qué fue lo que más llamó tu atención del material visual?\n¿Cómo se relaciona con nuestro proyecto de la quincena?'
    )
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  });

  return bloques;
}

function construirBloqueFichaTrabajo(bloque, numeroAnexo) {
  const elementos = [];

  // Cinta de datos del estudiante para impresión
  elementos.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_GRAFITO },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_GRAFITO },
        left: { style: BorderStyle.SINGLE, size: 6, color: COLOR_GRAFITO },
        right: { style: BorderStyle.SINGLE, size: 6, color: COLOR_GRAFITO },
        insideVertical: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BORDE_SUAVE }
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 58, type: WidthType.PERCENTAGE },
              shading: { fill: COLOR_CREMA, type: ShadingType.CLEAR },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({ text: 'Nombre del alumno(a): ', bold: true, size: 20, color: COLOR_GRAFITO }),
                    new TextRun({ text: '___________________________________', size: 20, color: COLOR_GRAFITO })
                  ]
                })
              ]
            }),
            new TableCell({
              width: { size: 20, type: WidthType.PERCENTAGE },
              shading: { fill: COLOR_CREMA, type: ShadingType.CLEAR },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({ text: 'Grupo: ', bold: true, size: 20, color: COLOR_GRAFITO }),
                    new TextRun({ text: '________', size: 20, color: COLOR_GRAFITO })
                  ]
                })
              ]
            }),
            new TableCell({
              width: { size: 22, type: WidthType.PERCENTAGE },
              shading: { fill: COLOR_CREMA, type: ShadingType.CLEAR },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({ text: 'Fecha: ', bold: true, size: 20, color: COLOR_GRAFITO }),
                    new TextRun({ text: '__________', size: 20, color: COLOR_GRAFITO })
                  ]
                })
              ]
            })
          ]
        })
      ]
    })
  );

  // Encabezado de la Ficha de Trabajo
  elementos.push(
    new Paragraph({
      spacing: { before: 220, after: 100 },
      children: [
        new TextRun({
          text: `★ ANEXO ${numeroAnexo} · FICHA DE TRABAJO: ${String(bloque.titulo || 'Actividad').toUpperCase()}`,
          bold: true,
          size: 25,
          color: COLOR_GRAFITO
        })
      ]
    })
  );

  if (bloque.pda_vinculado) {
    elementos.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [
          new TextRun({ text: 'Aprendizaje (PDA): ', bold: true, size: 19, color: COLOR_TERRACOTA }),
          new TextRun({ text: String(bloque.pda_vinculado), italics: true, size: 19, color: COLOR_GRAFITO })
        ]
      })
    );
  }

  elementos.push(
    new Paragraph({
      spacing: { after: 180 },
      children: [
        new TextRun({ text: 'Instrucciones: ', bold: true, size: 21, color: COLOR_GRAFITO }),
        new TextRun({ text: String(bloque.instrucciones || ''), size: 21, color: COLOR_GRAFITO })
      ]
    })
  );

  const listaEjercicios = Array.isArray(bloque.ejercicios)
    ? bloque.ejercicios
    : String(bloque.ejercicios || '').split(/\r?\n/).filter(Boolean);

  listaEjercicios.forEach((ej, idx) => {
    const prefijo = /^\d+[\.\)]/.test(ej.trim()) ? '' : `${idx + 1}. `;
    elementos.push(
      new Paragraph({
        spacing: { before: 120, after: 80 },
        children: [new TextRun({ text: `${prefijo}${ej}`, bold: true, size: 21, color: COLOR_GRAFITO })]
      }),
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: '____________________________________________________________________________________',
            color: '94A3B8',
            size: 20
          })
        ]
      }),
      new Paragraph({
        spacing: { after: 140 },
        children: [
          new TextRun({
            text: '____________________________________________________________________________________',
            color: '94A3B8',
            size: 20
          })
        ]
      })
    );
  });

  // Barra de autoevaluación con símbolos Unicode seguros
  elementos.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 4, color: COLOR_VERDE },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: COLOR_VERDE },
        left: { style: BorderStyle.SINGLE, size: 4, color: COLOR_VERDE },
        right: { style: BorderStyle.SINGLE, size: 4, color: COLOR_VERDE }
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              shading: { fill: COLOR_CREMA, type: ShadingType.CLEAR },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({ text: 'MI AUTOEVALUACIÓN:   ', bold: true, size: 19, color: COLOR_GRAFITO }),
                    new TextRun({ text: '(   ) ★ ★ ★ Lo logré con seguridad     ', size: 19, color: COLOR_GRAFITO }),
                    new TextRun({ text: '(   ) ● ● Estoy en proceso     ', size: 19, color: COLOR_GRAFITO }),
                    new TextRun({ text: '(   ) ♥ Necesito apoyo', size: 19, color: COLOR_GRAFITO })
                  ]
                })
              ]
            })
          ]
        })
      ]
    })
  );

  return elementos;
}

function construirBloqueRecortableTarjetas(bloque, numeroAnexo) {
  const elementos = [];

  elementos.push(
    new Paragraph({
      spacing: { before: 240, after: 80 },
      children: [
        new TextRun({
          text: `● ANEXO ${numeroAnexo} · MATERIAL RECORTABLE: ${String(bloque.titulo || 'Tarjetas Didácticas').toUpperCase()}`,
          bold: true,
          size: 25,
          color: COLOR_GRAFITO
        })
      ]
    }),
    new Paragraph({
      spacing: { after: 160 },
      children: [
        new TextRun({
          text: '✂ Indicación de recorte: ',
          bold: true,
          size: 20,
          color: COLOR_TERRACOTA
        }),
        new TextRun({
          text: String(
            bloque.dinamica ||
              'Recorta cada tarjeta siguiendo cuidadosamente la línea punteada y utiliza los símbolos (★, ●, ▲, ♥) para la actividad.'
          ),
          size: 20,
          color: COLOR_GRAFITO
        })
      ]
    })
  );

  const tarjetasRaw = Array.isArray(bloque.tarjetas) && bloque.tarjetas.length > 0
    ? bloque.tarjetas
    : [
        { simbolo: '★', titulo: 'Tarjeta 1', contenido: 'Elemento clave de la actividad' },
        { simbolo: '●', titulo: 'Tarjeta 2', contenido: 'Par correspondiente o ejemplo' },
        { simbolo: '▲', titulo: 'Tarjeta 3', contenido: 'Pregunta o reto del equipo' },
        { simbolo: '♥', titulo: 'Tarjeta 4', contenido: 'Aplicación en la vida cotidiana' }
      ];

  // Asegurar número par de celdas para cuadrícula limpia de 2 columnas con BorderStyle.DASHED
  const tarjetas = [...tarjetasRaw];
  if (tarjetas.length % 2 !== 0) {
    const simExtra = SIMBOLOS_TARJETAS_UNICODE[tarjetas.length % SIMBOLOS_TARJETAS_UNICODE.length];
    tarjetas.push({
      simbolo: simExtra,
      titulo: 'Tarjeta Comodín (Crea tu propio ejemplo)',
      contenido: 'Escribe o dibuja aquí un ejemplo adicional descubierto por tu equipo.'
    });
  }

  const bordePunteadoRecorte = {
    style: BorderStyle.DASHED,
    size: 10,
    color: COLOR_GRAFITO
  };

  const filasTarjetas = [];
  for (let i = 0; i < tarjetas.length; i += 2) {
    const par = [tarjetas[i], tarjetas[i + 1]];
    const celdasFila = par.map((t, colIdx) => {
      const idxGlobal = i + colIdx;
      const simboloSeguro = SIMBOLOS_TARJETAS_UNICODE.includes(t.simbolo)
        ? t.simbolo
        : SIMBOLOS_TARJETAS_UNICODE[idxGlobal % SIMBOLOS_TARJETAS_UNICODE.length];

      return new TableCell({
        width: { size: 50, type: WidthType.PERCENTAGE },
        borders: {
          top: bordePunteadoRecorte,
          bottom: bordePunteadoRecorte,
          left: bordePunteadoRecorte,
          right: bordePunteadoRecorte
        },
        margins: {
          top: 160,
          bottom: 160,
          left: 180,
          right: 180
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: `${simboloSeguro}  #${idxGlobal + 1}`,
                bold: true,
                size: 24,
                color: COLOR_TERRACOTA
              })
            ]
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 100 },
            children: [
              new TextRun({
                text: `${simboloSeguro} ${String(t.titulo || `Tarjeta ${idxGlobal + 1}`)}`,
                bold: true,
                size: 22,
                color: COLOR_GRAFITO
              })
            ]
          }),
          ...crearParrafosMultilinea(t.contenido, { size: 20 }),
          new Paragraph({
            alignment: AlignmentType.LEFT,
            spacing: { before: 80 },
            children: [
              new TextRun({
                text: `✂ ─ ─ ─ ${simboloSeguro} ─ ─ ─`,
                size: 16,
                color: '64748B'
              })
            ]
          })
        ]
      });
    });

    filasTarjetas.push(new TableRow({ children: celdasFila }));
  }

  elementos.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: bordePunteadoRecorte,
        bottom: bordePunteadoRecorte,
        left: bordePunteadoRecorte,
        right: bordePunteadoRecorte,
        insideHorizontal: bordePunteadoRecorte,
        insideVertical: bordePunteadoRecorte
      },
      rows: filasTarjetas
    })
  );

  return elementos;
}

function construirBloqueMarcoVisualExterno(bloque, numeroAnexo) {
  const elementos = [];

  elementos.push(
    new Paragraph({
      spacing: { before: 240, after: 100 },
      children: [
        new TextRun({
          text: `▲ ANEXO ${numeroAnexo} · MARCO VISUAL Y REFERENCIA MULTIMEDIA: ${String(
            bloque.titulo || 'Exploración Visual'
          ).toUpperCase()}`,
          bold: true,
          size: 25,
          color: COLOR_GRAFITO
        })
      ]
    })
  );

  // Recuadro guía para el docente con términos exactos de búsqueda (YouTube / Pinterest / Google — 0 imágenes IA)
  elementos.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_TERRACOTA },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_TERRACOTA },
        left: { style: BorderStyle.SINGLE, size: 12, color: COLOR_TERRACOTA },
        right: { style: BorderStyle.SINGLE, size: 6, color: COLOR_TERRACOTA }
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              shading: { fill: COLOR_CREMA, type: ShadingType.CLEAR },
              margins: { top: 120, bottom: 120, left: 160, right: 160 },
              children: [
                new Paragraph({
                  spacing: { after: 60 },
                  children: [
                    new TextRun({
                      text: 'GUÍA DE RECURSOS VISUALES PARA EL DOCENTE (Búsqueda directa recomendada):',
                      bold: true,
                      size: 19,
                      color: COLOR_TERRACOTA
                    })
                  ]
                }),
                new Paragraph({
                  spacing: { after: 40 },
                  children: [
                    new TextRun({
                      text: '▶ Término exacto en YouTube: ',
                      bold: true,
                      size: 19,
                      color: COLOR_GRAFITO
                    }),
                    new TextRun({
                      text: `"${String(bloque.referencia_youtube || 'video educativo SEP tema de la quincena')}"`,
                      italics: true,
                      size: 19,
                      color: COLOR_GRAFITO
                    })
                  ]
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: '★ Término gráfico en Pinterest / Google Imágenes: ',
                      bold: true,
                      size: 19,
                      color: COLOR_GRAFITO
                    }),
                    new TextRun({
                      text: `"${String(bloque.termino_busqueda_grafica || 'lámina didáctica imprimible blanco y negro')}"`,
                      italics: true,
                      size: 19,
                      color: COLOR_GRAFITO
                    })
                  ]
                })
              ]
            })
          ]
        })
      ]
    })
  );

  elementos.push(
    new Paragraph({
      spacing: { before: 160, after: 120 },
      children: [
        new TextRun({ text: 'Consigna para el alumno(a): ', bold: true, size: 21, color: COLOR_GRAFITO }),
        new TextRun({
          text: String(
            bloque.consigna_alumno ||
              'Pega dentro del siguiente marco el recorte impreso o dibuja tu esquema a partir del recurso observado.'
          ),
          size: 21,
          color: COLOR_GRAFITO
        })
      ]
    })
  );

  // Marco grande imprimible para dibujo o pegado de lámina externa
  elementos.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.DOUBLE, size: 10, color: COLOR_GRAFITO },
        bottom: { style: BorderStyle.DOUBLE, size: 10, color: COLOR_GRAFITO },
        left: { style: BorderStyle.DOUBLE, size: 10, color: COLOR_GRAFITO },
        right: { style: BorderStyle.DOUBLE, size: 10, color: COLOR_GRAFITO }
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              margins: { top: 240, bottom: 240, left: 200, right: 200 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 600 },
                  children: [
                    new TextRun({
                      text: '★   ESPACIO PARA ESQUEMA, DIBUJO O LÁMINA RECORTABLE   ★',
                      italics: true,
                      size: 18,
                      color: '94A3B8'
                    })
                  ]
                }),
                new Paragraph({ spacing: { after: 600 }, children: [new TextRun({ text: ' ' })] }),
                new Paragraph({ spacing: { after: 600 }, children: [new TextRun({ text: ' ' })] }),
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    new TextRun({
                      text: '♥ Mi registro visual del proyecto',
                      size: 17,
                      color: '94A3B8'
                    })
                  ]
                })
              ]
            })
          ]
        })
      ]
    })
  );

  const preguntas = Array.isArray(bloque.preguntas_cierre)
    ? bloque.preguntas_cierre
    : String(bloque.preguntas_cierre || '').split(/\r?\n/).filter(Boolean);

  preguntas.forEach((preg) => {
    elementos.push(
      new Paragraph({
        spacing: { before: 140, after: 60 },
        children: [new TextRun({ text: `● ${preg}`, bold: true, size: 20, color: COLOR_GRAFITO })]
      }),
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: '____________________________________________________________________________________',
            color: '94A3B8',
            size: 20
          })
        ]
      })
    );
  });

  return elementos;
}

/**
 * Ensambla en memoria (Buffer) el Cuadernillo de Anexos (Anexos_Quincena.docx)
 * 100% determinista con librería docx (cero rasterización SVG/PNG, cero disco).
 */
async function ensamblarCuadernilloAnexosDocx(datosConfirmados = {}) {
  const tituloCuadernillo =
    datosConfirmados.titulo_cuadernillo ||
    datosConfirmados.nombre_proyecto ||
    'CUADERNILLO DE ANEXOS DIDÁCTICOS DE LA QUINCENA';
  const subtituloGrupo =
    datosConfirmados.grado_grupo ||
    datosConfirmados.encabezado_grupo ||
    'Nueva Escuela Mexicana · Material Imprimible para el Aula';

  const bloques = normalizarBloquesAnexos(datosConfirmados);
  const children = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: '★  ●  ▲  ♥   DIDACTIA · CUADERNILLO IMPRIMIBLE   ♥  ▲  ●  ★',
          bold: true,
          size: 18,
          color: COLOR_TERRACOTA
        })
      ]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: String(tituloCuadernillo).toUpperCase(),
          bold: true,
          size: 30,
          color: COLOR_GRAFITO
        })
      ]
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 260 },
      children: [
        new TextRun({
          text: String(subtituloGrupo),
          italics: true,
          size: 21,
          color: '475569'
        })
      ]
    })
  ];

  bloques.forEach((bloque, idx) => {
    if (idx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    const numero = idx + 1;
    if (bloque.tipo === 'recortable_tarjetas') {
      children.push(...construirBloqueRecortableTarjetas(bloque, numero));
    } else if (bloque.tipo === 'marco_visual_externo') {
      children.push(...construirBloqueMarcoVisualExterno(bloque, numero));
    } else {
      children.push(...construirBloqueFichaTrabajo(bloque, numero));
    }
  });

  const doc = new Document({
    sections: [{ children }]
  });

  const buffer = await Packer.toBuffer(doc);
  return {
    buffer,
    ext: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    filename: 'Anexos_Quincena.docx'
  };
}

/**
 * Ensamblador determinista en memoria para Rúbrica / Lista de Cotejo, Ficha Descriptiva
 * o Informe para Dirección cuando el docente no seleccionó una plantilla externa específica.
 */
async function ensamblarDocumentoEstructuradoGenericoDocx(tituloDocumento, subtitulo, mapaEtiquetas, datosConfirmados) {
  const filas = [
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 30, type: WidthType.PERCENTAGE },
          shading: { fill: COLOR_GRAFITO, type: ShadingType.CLEAR },
          margins: { top: 100, bottom: 100, left: 120, right: 120 },
          children: [
            new Paragraph({
              children: [new TextRun({ text: 'APARTADO OFICIAL', bold: true, color: 'FFFFFF', size: 21 })]
            })
          ]
        }),
        new TableCell({
          width: { size: 70, type: WidthType.PERCENTAGE },
          shading: { fill: COLOR_GRAFITO, type: ShadingType.CLEAR },
          margins: { top: 100, bottom: 100, left: 120, right: 120 },
          children: [
            new Paragraph({
              children: [new TextRun({ text: 'DESARROLLO Y VALORACIÓN PEDAGÓGICA', bold: true, color: 'FFFFFF', size: 21 })]
            })
          ]
        })
      ]
    })
  ];

  Object.entries(datosConfirmados || {}).forEach(([llave, valor]) => {
    if (typeof valor === 'object' && valor !== null) return;
    const etiqueta = mapaEtiquetas?.[llave] || llave.replace(/_/g, ' ').toUpperCase();
    filas.push(
      new TableRow({
        children: [
          new TableCell({
            width: { size: 30, type: WidthType.PERCENTAGE },
            shading: { fill: COLOR_CREMA, type: ShadingType.CLEAR },
            margins: { top: 100, bottom: 100, left: 120, right: 120 },
            children: [
              new Paragraph({
                children: [new TextRun({ text: String(etiqueta), bold: true, color: COLOR_GRAFITO, size: 20 })]
              })
            ]
          }),
          new TableCell({
            width: { size: 70, type: WidthType.PERCENTAGE },
            margins: { top: 100, bottom: 100, left: 120, right: 120 },
            children: crearParrafosMultilinea(valor)
          })
        ]
      })
    );
  });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: String(tituloDocumento).toUpperCase(),
                bold: true,
                size: 28,
                color: COLOR_GRAFITO
              })
            ]
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 220 },
            children: [
              new TextRun({
                text: String(subtitulo || 'Nueva Escuela Mexicana · SEP'),
                italics: true,
                size: 20,
                color: '475569'
              })
            ]
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BORDE_SUAVE },
              bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BORDE_SUAVE },
              left: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BORDE_SUAVE },
              right: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BORDE_SUAVE },
              insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BORDE_SUAVE },
              insideVertical: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BORDE_SUAVE }
            },
            rows: filas
          })
        ]
      }
    ]
  });

  const buffer = await Packer.toBuffer(doc);
  return {
    buffer,
    ext: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  };
}

module.exports = {
  SIMBOLOS_TARJETAS_UNICODE,
  renderizarPlantillaUsuarioEnMemoria,
  ensamblarCuadernilloAnexosDocx,
  ensamblarDocumentoEstructuradoGenericoDocx
};
