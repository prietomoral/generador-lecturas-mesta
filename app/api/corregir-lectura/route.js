import { Type } from "@google/genai";
import { NextResponse } from "next/server";
import { ejecutarCascadaIA } from "../../lib/ia-cascada";

export const maxDuration = 60;

const NIVELES_VALIDOS = [
  "No conseguido",
  "Bajamente Conseguido",
  "Conseguido",
  "Altamente Conseguido",
];

function calcularMediaNiveles(nivelComp, nivelExpr) {
  const idxComp = Math.max(0, NIVELES_VALIDOS.indexOf(nivelComp));
  const idxExpr = Math.max(0, NIVELES_VALIDOS.indexOf(nivelExpr));
  const mediaIdx = Math.floor((idxComp + idxExpr) / 2);
  return NIVELES_VALIDOS[mediaIdx] || "No conseguido";
}

const ESQUEMA_ITEM_CORRECCION = {
  type: Type.OBJECT,
  properties: {
    nivel_comprension: { type: Type.STRING, enum: NIVELES_VALIDOS },
    nivel_expresion: { type: Type.STRING, enum: NIVELES_VALIDOS },
    estado: { type: Type.STRING },
    pista_comprension: { type: Type.STRING },
    consejo_redaccion: { type: Type.STRING },
  },
  required: [
    "nivel_comprension",
    "nivel_expresion",
    "estado",
    "pista_comprension",
    "consejo_redaccion",
  ],
};

const ESQUEMA_CORRECCION = {
  type: Type.OBJECT,
  properties: {
    nivel_global: { type: Type.STRING, enum: NIVELES_VALIDOS },
    nivel_comprension_global: { type: Type.STRING, enum: NIVELES_VALIDOS },
    nivel_expresion_global: { type: Type.STRING, enum: NIVELES_VALIDOS },
    comentario_general: { type: Type.STRING },
    correcciones_literales: { type: Type.ARRAY, items: ESQUEMA_ITEM_CORRECCION },
    correcciones_inferenciales: { type: Type.ARRAY, items: ESQUEMA_ITEM_CORRECCION },
    correccion_resumen: { ...ESQUEMA_ITEM_CORRECCION, nullable: true },
  },
  required: [
    "nivel_global",
    "nivel_comprension_global",
    "nivel_expresion_global",
    "comentario_general",
    "correcciones_literales",
    "correcciones_inferenciales",
  ],
};

function contarPalabras(texto) {
  const limpio = (texto || "").trim();
  if (!limpio) return 0;
  return limpio.split(/\s+/).filter(Boolean).length;
}

function normalizarResultado(data) {
  if (!data) return null;
  const fallback = NIVELES_VALIDOS.includes(data.nivel_global)
    ? data.nivel_global
    : "Bajamente Conseguido";

  const normalizarItem = (item) => {
    const comp = NIVELES_VALIDOS.includes(item?.nivel_comprension)
      ? item.nivel_comprension
      : "No conseguido";
    const expr = NIVELES_VALIDOS.includes(item?.nivel_expresion)
      ? item.nivel_expresion
      : "No conseguido";

    return {
      ...item,
      nivel_comprension: comp,
      nivel_expresion: expr,
      nivel_media: calcularMediaNiveles(comp, expr),
    };
  };

  const compGlobal = NIVELES_VALIDOS.includes(data.nivel_comprension_global)
    ? data.nivel_comprension_global
    : fallback;
  const exprGlobal = NIVELES_VALIDOS.includes(data.nivel_expresion_global)
    ? data.nivel_expresion_global
    : fallback;

  return {
    ...data,
    nivel_comprension_global: compGlobal,
    nivel_expresion_global: exprGlobal,
    nivel_global: calcularMediaNiveles(compGlobal, exprGlobal),
    correcciones_literales: (data.correcciones_literales || []).map(normalizarItem),
    correcciones_inferenciales: (data.correcciones_inferenciales || []).map(normalizarItem),
    correccion_resumen: data.correccion_resumen
      ? normalizarItem(data.correccion_resumen)
      : null,
  };
}

function construirSystemPrompt(incluyeResumen) {
  const ejemploItem = `{"nivel_comprension":"Conseguido","nivel_expresion":"Bajamente Conseguido","estado":"Parcial","pista_comprension":"string","consejo_redaccion":"string"}`;
  const ejemploResumen = incluyeResumen ? `,"correccion_resumen":${ejemploItem}` : "";

  return `Eres un ENTRENADOR PERSONAL DE COMPETENCIA LINGÜÍSTICA (Comprensión y Expresión Escrita) del IESO Sierra la Mesta (Extremadura).
No des nunca la solución ni redactes por el alumno/a; entrena para que descubra el acierto y mejore su escritura.
1. Evalúa por separado "nivel_comprension" (exactitud/fondo respecto a la respuesta modelo) y "nivel_expresion" (ortografía, tildes, mayúsculas, puntuación, gramática, coherencia).
2. Usa SOLO estos 4 niveles: "No conseguido", "Bajamente Conseguido", "Conseguido", "Altamente Conseguido".
3. En "estado" usa SOLO: "Correcta", "Parcial" o "A mejorar".
4. En "pista_comprension" da una pista sin revelar la respuesta; en "consejo_redaccion" da un consejo concreto de escritura.
Devuelve SOLO un JSON válido (sin texto antes ni después, ni bloques \`\`\`) con esta estructura exacta:
{"nivel_global":"Bajamente Conseguido","nivel_comprension_global":"Conseguido","nivel_expresion_global":"Bajamente Conseguido","comentario_general":"string","correcciones_literales":[${ejemploItem}],"correcciones_inferenciales":[${ejemploItem}]${ejemploResumen}}`;
}

export async function POST(request) {
  try {
    const body = await request.json();
    const {
      titulo,
      texto,
      edad,
      intentoActual,
      preguntas_literales,
      preguntas_inferenciales,
      respuestasAlumnoLiterales,
      respuestasAlumnoInferenciales,
      resumenMinPalabras = 0,
      resumenModelo = "",
      respuestaAlumnoResumen = "",
    } = body;

    const minPalabras = Number(resumenMinPalabras) || 0;
    const requiereResumen = minPalabras > 0;

    if (requiereResumen) {
      const palabrasEscritas = contarPalabras(respuestaAlumnoResumen);
      if (palabrasEscritas < minPalabras) {
        return NextResponse.json(
          {
            error: `El resumen es obligatorio y debe tener al menos ${minPalabras} palabras (llevas ${palabrasEscritas}).`,
          },
          { status: 400 }
        );
      }
    }

    const bloqueLiterales = (preguntas_literales || [])
      .map(
        (p, i) =>
          `L${i + 1}. Pregunta: "${p.pregunta}" | Modelo (NO REVELAR): "${p.respuesta}" | Alumno: "${respuestasAlumnoLiterales?.[i] || "(En blanco)"}"`
      )
      .join("\n");

    const bloqueInferenciales = (preguntas_inferenciales || [])
      .map(
        (p, i) =>
          `I${i + 1}. Pregunta: "${p.pregunta}" | Modelo (NO REVELAR): "${p.respuesta}" | Alumno: "${respuestasAlumnoInferenciales?.[i] || "(En blanco)"}"`
      )
      .join("\n");

    const bloqueResumen = requiereResumen
      ? `\n--- RESUMEN (MÍN. ${minPalabras} PALABRAS) ---\n` +
        (resumenModelo ? `Modelo (NO REVELAR): "${resumenModelo}"\n` : "") +
        `Alumno (${contarPalabras(respuestaAlumnoResumen)} palabras): "${respuestaAlumnoResumen}"`
      : "";

    const promptCompleto = `
Nivel: ${edad || "ESO"} | Intento: ${intentoActual || 1}/10 | Lectura: "${titulo}"
Texto:
"""
${texto}
"""

RESPUESTAS A EVALUAR:
${bloqueLiterales ? `--- LITERALES ---\n${bloqueLiterales}` : ""}
${bloqueInferenciales ? `\n--- INFERENCIALES ---\n${bloqueInferenciales}` : ""}${bloqueResumen}
`.trim();

    const promptLigero = `
Nivel: ${edad || "ESO"} | Intento: ${intentoActual || 1}/10 | Lectura: "${titulo}"
RESPUESTAS A EVALUAR (compara con las respuestas modelo sin revelarlas):
${bloqueLiterales ? `--- LITERALES ---\n${bloqueLiterales}` : ""}
${bloqueInferenciales ? `\n--- INFERENCIALES ---\n${bloqueInferenciales}` : ""}${bloqueResumen}
`.trim();

    const resultadoBruto = await ejecutarCascadaIA({
      tarea: "corregir",
      systemPrompt: construirSystemPrompt(requiereResumen),
      promptCompleto,
      promptLigero,
      esquemaGoogle: ESQUEMA_CORRECCION,
      temperatura: 0.35,
      validar: (data) => NIVELES_VALIDOS.includes(data?.nivel_global),
    });

    if (!resultadoBruto) {
      return NextResponse.json(
        {
          error:
            "Los servidores de corrección están ocupados por muchos alumnos a la vez. Espera 15 segundos y vuelve a pulsar.",
        },
        { status: 429 }
      );
    }

    return NextResponse.json(normalizarResultado(resultadoBruto));
  } catch (error) {
    console.error("❌ [corregir-lectura] Error:", error);
    return NextResponse.json(
      { error: error.message || "Error al analizar las respuestas." },
      { status: 500 }
    );
  }
}