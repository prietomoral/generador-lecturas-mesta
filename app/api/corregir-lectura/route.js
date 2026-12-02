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
    estado: { type: Type.STRING, enum: ["Correcta", "Parcial", "A mejorar"] },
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

function normalizarResultado(data, numLit, numInf, incluyeResumen) {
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
      nivel_comprension: comp,
      nivel_expresion: expr,
      nivel_media: calcularMediaNiveles(comp, expr),
      estado: ["Correcta", "Parcial", "A mejorar"].includes(item?.estado)
        ? item.estado
        : comp === "Conseguido" || comp === "Altamente Conseguido"
        ? "Correcta"
        : "A mejorar",
      pista_comprension:
        (item?.pista_comprension || "").trim() ||
        "Relee con atención el fragmento del texto relacionado con la pregunta y compáralo con lo que has escrito.",
      consejo_redaccion:
        (item?.consejo_redaccion || "").trim() ||
        "Redacta una oración completa empezando con mayúscula, revisa las tildes y termina con punto.",
    };
  };

  const compGlobal = NIVELES_VALIDOS.includes(data.nivel_comprension_global)
    ? data.nivel_comprension_global
    : fallback;
  const exprGlobal = NIVELES_VALIDOS.includes(data.nivel_expresion_global)
    ? data.nivel_expresion_global
    : fallback;

  // Garantizar alineación exacta 1 a 1 con las preguntas enviadas
  const litRaw = Array.isArray(data.correcciones_literales) ? data.correcciones_literales : [];
  const infRaw = Array.isArray(data.correcciones_inferenciales)
    ? data.correcciones_inferenciales
    : [];

  const correcciones_literales = Array.from({ length: numLit }, (_, i) =>
    normalizarItem(litRaw[i])
  );
  const correcciones_inferenciales = Array.from({ length: numInf }, (_, i) =>
    normalizarItem(infRaw[i])
  );

  return {
    nivel_comprension_global: compGlobal,
    nivel_expresion_global: exprGlobal,
    nivel_global: calcularMediaNiveles(compGlobal, exprGlobal),
    comentario_general:
      (data.comentario_general || "").trim() ||
      "Revisa las indicaciones de cada apartado para mejorar tanto la comprensión del texto como tu expresión escrita.",
    correcciones_literales,
    correcciones_inferenciales,
    correccion_resumen:
      incluyeResumen && data.correccion_resumen
        ? normalizarItem(data.correccion_resumen)
        : null,
  };
}

function construirSystemPrompt(numLit, numInf, incluyeResumen) {
  const ejemploItem = `{"nivel_comprension":"Conseguido","nivel_expresion":"Bajamente Conseguido","estado":"Parcial","pista_comprension":"En tu respuesta mencionas bien X, pero te falta explicar Y según el texto.","consejo_redaccion":"Empieza con mayúscula, revisa la tilde en 'además' y cierra la oración con punto."}`;

  const ejemploLit =
    numLit > 0 ? Array.from({ length: numLit }, () => ejemploItem).join(",") : "";
  const ejemploInf =
    numInf > 0 ? Array.from({ length: numInf }, () => ejemploItem).join(",") : "";
  const ejemploResumen = incluyeResumen
    ? `,"correccion_resumen":${ejemploItem}`
    : `,"correccion_resumen":null`;

  return `Eres un ENTRENADOR PERSONAL DE COMPETENCIA LINGÜÍSTICA (Comprensión y Expresión Escrita) del IESO Sierra la Mesta (Extremadura).
Tu función es evaluar con rigor y coherencia pedagógica la respuesta real del alumno/a frente al texto y a la respuesta modelo, SIN revelar nunca la solución literal ni redactar por él/ella.

REGLAS ESTRICTAS DE COHERENCIA Y EVALUACIÓN:
1. Evalúa EXCLUSIVAMENTE lo que el alumno/a ha escrito. No inventes contenido que no esté en su respuesta ni des por buena una respuesta vacía, evasiva ("no sé", "asdf"), copiada sin sentido o incorrecta respecto al texto.
2. Si la respuesta está en blanco o no responde a lo preguntado, pon "No conseguido" en ambos indicadores.
3. Evalúa por separado:
   - "nivel_comprension": fidelidad, exactitud y profundidad respecto a la información del texto y la respuesta modelo.
   - "nivel_expresion": ortografía (b/v, h, g/j), tildes, mayúscula inicial, punto final, concordancia gramatical y construcción de oración completa. Si hay faltas graves o falta punto/mayúscula, NO puede ser "Altamente Conseguido".
4. Usa SOLO estos 4 niveles exactos: "No conseguido", "Bajamente Conseguido", "Conseguido", "Altamente Conseguido".
5. Usa SOLO estos 3 valores en "estado": "Correcta", "Parcial" o "A mejorar".
6. En "pista_comprension" (2-3 frases): refiere brevemente lo que el alumno escribió, indica qué acierta o qué idea le falta y dale una pista concreta para localizarlo o deducirlo en el texto, SIN dar la respuesta hecha.
7. En "consejo_redaccion" (1-2 frases): señala errores concretos de su propia frase (tildes, mayúsculas, puntuación, repeticiones o sintaxis) y cómo mejorarla.
8. CARDINALIDAD OBLIGATORIA:
   - "correcciones_literales" DEBE tener EXACTAMENTE ${numLit} elemento(s)${numLit === 0 ? " (array vacío [])" : ""}.
   - "correcciones_inferenciales" DEBE tener EXACTAMENTE ${numInf} elemento(s)${numInf === 0 ? " (array vacío [])" : ""}.
   - "correccion_resumen" DEBE ser ${incluyeResumen ? "un objeto de evaluación" : "null"}.

Devuelve SOLO un JSON válido (sin texto antes ni después, ni bloques \`\`\`) con esta estructura exacta:
{"nivel_global":"Bajamente Conseguido","nivel_comprension_global":"Conseguido","nivel_expresion_global":"Bajamente Conseguido","comentario_general":"Valoración breve y motivadora del trabajo.","correcciones_literales":[${ejemploLit}],"correcciones_inferenciales":[${ejemploInf}]${ejemploResumen}}`;
}

export async function POST(request) {
  try {
    const body = await request.json();
    const {
      titulo,
      texto,
      edad,
      intentoActual,
      preguntas_literales = [],
      preguntas_inferenciales = [],
      respuestasAlumnoLiterales = [],
      respuestasAlumnoInferenciales = [],
      resumenMinPalabras = 0,
      resumenModelo = "",
      respuestaAlumnoResumen = "",
    } = body;

    const numLit = Array.isArray(preguntas_literales) ? preguntas_literales.length : 0;
    const numInf = Array.isArray(preguntas_inferenciales) ? preguntas_inferenciales.length : 0;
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

    const bloqueLiterales = preguntas_literales
      .map(
        (p, i) =>
          `L${i + 1}. Pregunta: "${p.pregunta}"\n   Respuesta modelo (NO REVELAR): "${p.respuesta}"\n   Respuesta escrita por el alumno/a: "${(respuestasAlumnoLiterales?.[i] || "").trim() || "(En blanco)"}"`
      )
      .join("\n\n");

    const bloqueInferenciales = preguntas_inferenciales
      .map(
        (p, i) =>
          `I${i + 1}. Pregunta: "${p.pregunta}"\n   Respuesta modelo (NO REVELAR): "${p.respuesta}"\n   Respuesta escrita por el alumno/a: "${(respuestasAlumnoInferenciales?.[i] || "").trim() || "(En blanco)"}"`
      )
      .join("\n\n");

    const bloqueResumen = requiereResumen
      ? `\n--- RESUMEN (MÍN. ${minPalabras} PALABRAS) ---\n` +
        (resumenModelo ? `Resumen modelo (NO REVELAR): "${resumenModelo}"\n` : "") +
        `Resumen escrito por el alumno/a (${contarPalabras(respuestaAlumnoResumen)} palabras): "${respuestaAlumnoResumen.trim()}"`
      : "";

    const promptCompleto = `
Nivel educativo: ${edad || "ESO"} | Intento: ${intentoActual || 1}/10 | Lectura: "${titulo}"
Texto de referencia:
"""
${texto}
"""

RESPUESTAS A EVALUAR (devuelve exactamente ${numLit} en correcciones_literales, ${numInf} en correcciones_inferenciales y correccion_resumen=${requiereResumen ? "objeto" : "null"}):
${bloqueLiterales ? `--- LITERALES (${numLit}) ---\n${bloqueLiterales}` : ""}
${bloqueInferenciales ? `\n--- INFERENCIALES (${numInf}) ---\n${bloqueInferenciales}` : ""}${bloqueResumen}
`.trim();

    const promptLigero = `
Nivel educativo: ${edad || "ESO"} | Intento: ${intentoActual || 1}/10 | Lectura: "${titulo}"
RESPUESTAS A EVALUAR (devuelve exactamente ${numLit} en correcciones_literales, ${numInf} en correcciones_inferenciales y correccion_resumen=${requiereResumen ? "objeto" : "null"}):
${bloqueLiterales ? `--- LITERALES (${numLit}) ---\n${bloqueLiterales}` : ""}
${bloqueInferenciales ? `\n--- INFERENCIALES (${numInf}) ---\n${bloqueInferenciales}` : ""}${bloqueResumen}
`.trim();

    const resultadoBruto = await ejecutarCascadaIA({
      tarea: "corregir",
      systemPrompt: construirSystemPrompt(numLit, numInf, requiereResumen),
      promptCompleto,
      promptLigero,
      esquemaGoogle: ESQUEMA_CORRECCION,
      temperatura: 0.15,
      validar: (data) => {
        if (!NIVELES_VALIDOS.includes(data?.nivel_global)) return false;
        const litOk =
          Array.isArray(data?.correcciones_literales) &&
          data.correcciones_literales.length === numLit;
        const infOk =
          Array.isArray(data?.correcciones_inferenciales) &&
          data.correcciones_inferenciales.length === numInf;
        const resOk = requiereResumen ? Boolean(data?.correccion_resumen) : true;
        return litOk && infOk && resOk;
      },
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

    return NextResponse.json(
      normalizarResultado(resultadoBruto, numLit, numInf, requiereResumen)
    );
  } catch (error) {
    console.error("❌ [corregir-lectura] Error:", error);
    return NextResponse.json(
      { error: error.message || "Error al analizar las respuestas." },
      { status: 500 }
    );
  }
}