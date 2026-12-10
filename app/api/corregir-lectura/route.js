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

/**
 * Análisis mecánico objetivo del texto del alumno para evitar que la IA alucine
 * errores de mayúscula inicial o punto final cuando sí están presentes.
 */
function analizarFormaObjetiva(respuestaRaw) {
  const texto = (respuestaRaw || "").trim();
  if (!texto) {
    return {
      vacia: true,
      evasiva: false,
      etiqueta: "RESPUESTA EN BLANCO",
    };
  }

  const normalizada = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.!?¿¡,;:]+$/g, "")
    .trim();

  const evasivas = [
    "no se",
    "no lo se",
    "ni idea",
    "no tengo ni idea",
    "no entiendo",
    "no lo entiendo",
    "nada",
    "asdf",
    "nose",
    "nolose",
  ];
  const esEvasiva = evasivas.includes(normalizada) || texto.length < 3;

  const primerCaracter = texto.replace(/^[¿¡"«(]+/, "").charAt(0);
  const empiezaMayuscula =
    Boolean(primerCaracter) &&
    primerCaracter === primerCaracter.toUpperCase() &&
    primerCaracter !== primerCaracter.toLowerCase();

  const terminaPuntuacion = /[.!?…»")]$/.test(texto);

  return {
    vacia: false,
    evasiva: esEvasiva,
    empiezaMayuscula,
    terminaPuntuacion,
    etiqueta: [
      esEvasiva ? "RESPUESTA EVASIVA / SIN CONTENIDO" : "CON CONTENIDO",
      `Mayúscula inicial: ${empiezaMayuscula ? "SÍ (CORRECTO, PROHIBIDO reclamar mayúscula)" : "NO (falta mayúscula al empezar)"}`,
      `Punto/signo final: ${terminaPuntuacion ? "SÍ (CORRECTO, PROHIBIDO decir que falta punto final)" : "NO (falta punto final)"}`,
    ].join(" | "),
  };
}

function sanitizarConsejoRedaccion(consejo, analisis, respuestaAlumnoRaw = "") {
  let texto = (consejo || "").trim();
  if (!texto) {
    return "La construcción de la oración es correcta y comprensible.";
  }

  if (analisis?.terminaPuntuacion) {
    texto = texto
      .replace(
        /[^.!?]*\b(punto final|terminar con (un |su correspondiente )?punto|falta (el )?punto|pon(er)? (un )?punto)\b[^.!?]*[.!?]?/gi,
        ""
      )
      .trim();
  }

  if (analisis?.empiezaMayuscula) {
    texto = texto
      .replace(
        /[^.!?]*\b(mayúscula inicial|empezar con mayúscula|comenzar con mayúscula|falta (la )?mayúscula)\b[^.!?]*[.!?]?/gi,
        ""
      )
      .trim();
  }

  // Filtro anti-alucinaciones: si la IA cita entre comillas una palabra supuestamente errónea
  // que NO aparece literalmente en lo que escribió el alumno, eliminamos esa frase inventada.
  const respuestaMinus = (respuestaAlumnoRaw || "").toLowerCase();
  const frases = texto.match(/[^.!?]+[.!?]?/g) || [texto];
  const frasesValidas = frases.filter((frase) => {
    const citas = [...frase.matchAll(/['"«]([^'"»]{2,25})['"»]/g)].map((m) =>
      m[1].toLowerCase().trim()
    );
    if (citas.length === 0) return true;
    return citas.some((palabraCitada) => respuestaMinus.includes(palabraCitada));
  });

  texto = frasesValidas.join(" ").trim();

  return (
    texto ||
    (analisis?.evasiva
      ? "Redacta una oración completa usando información del texto y cuidando la ortografía."
      : "Buena expresión escrita: la oración está bien construida y es clara.")
  );
}

function normalizarResultado(
  data,
  analisisLit,
  analisisInf,
  analisisRes,
  incluyeResumen,
  respuestasLitRaw = [],
  respuestasInfRaw = [],
  respuestaResRaw = ""
) {
  if (!data) return null;

  const fallback = NIVELES_VALIDOS.includes(data.nivel_global)
    ? data.nivel_global
    : "Bajamente Conseguido";

  const normalizarItem = (item, analisis, respuestaRaw = "") => {
    const forzarNoConseguido = Boolean(analisis?.vacia || analisis?.evasiva);

    const comp = forzarNoConseguido
      ? "No conseguido"
      : NIVELES_VALIDOS.includes(item?.nivel_comprension)
      ? item.nivel_comprension
      : "No conseguido";

    const expr = forzarNoConseguido
      ? "No conseguido"
      : NIVELES_VALIDOS.includes(item?.nivel_expresion)
      ? item.nivel_expresion
      : "No conseguido";

    return {
      nivel_comprension: comp,
      nivel_expresion: expr,
      nivel_media: calcularMediaNiveles(comp, expr),
      estado: forzarNoConseguido
        ? "A mejorar"
        : ["Correcta", "Parcial", "A mejorar"].includes(item?.estado)
        ? item.estado
        : comp === "Conseguido" || comp === "Altamente Conseguido"
        ? "Correcta"
        : "A mejorar",
      pista_comprension:
        (item?.pista_comprension || "").trim() ||
        "Relee con atención el fragmento del texto relacionado con la pregunta y compáralo con lo que has escrito.",
      consejo_redaccion: sanitizarConsejoRedaccion(
        item?.consejo_redaccion,
        analisis,
        respuestaRaw
      ),
    };
  };

  const litRaw = Array.isArray(data.correcciones_literales) ? data.correcciones_literales : [];
  const infRaw = Array.isArray(data.correcciones_inferenciales)
    ? data.correcciones_inferenciales
    : [];

  const correcciones_literales = analisisLit.map((analisis, i) =>
    normalizarItem(litRaw[i], analisis, respuestasLitRaw?.[i] || "")
  );
  const correcciones_inferenciales = analisisInf.map((analisis, i) =>
    normalizarItem(infRaw[i], analisis, respuestasInfRaw?.[i] || "")
  );
  const correccion_resumen =
    incluyeResumen && data.correccion_resumen
      ? normalizarItem(data.correccion_resumen, analisisRes, respuestaResRaw)
      : null;

  const todosEvasivos =
    [...analisisLit, ...analisisInf, ...(incluyeResumen && analisisRes ? [analisisRes] : [])]
      .length > 0 &&
    [...analisisLit, ...analisisInf, ...(incluyeResumen && analisisRes ? [analisisRes] : [])].every(
      (a) => a.vacia || a.evasiva
    );

  const compGlobal = todosEvasivos
    ? "No conseguido"
    : NIVELES_VALIDOS.includes(data.nivel_comprension_global)
    ? data.nivel_comprension_global
    : fallback;
  const exprGlobal = todosEvasivos
    ? "No conseguido"
    : NIVELES_VALIDOS.includes(data.nivel_expresion_global)
    ? data.nivel_expresion_global
    : fallback;

  return {
    nivel_comprension_global: compGlobal,
    nivel_expresion_global: exprGlobal,
    nivel_global: calcularMediaNiveles(compGlobal, exprGlobal),
    comentario_general:
      (data.comentario_general || "").trim() ||
      "Revisa las indicaciones de cada apartado para mejorar tanto la comprensión del texto como tu expresión escrita.",
    correcciones_literales,
    correcciones_inferenciales,
    correccion_resumen,
  };
}

function construirSystemPrompt(numLit, numInf, incluyeResumen) {
  const ejemploItem = `{"nivel_comprension":"Conseguido","nivel_expresion":"Conseguido","estado":"Correcta","pista_comprension":"En tu respuesta explicas bien la idea principal del párrafo.","consejo_redaccion":"Buena redacción: oración clara, bien puntuada y sin faltas de ortografía."}`;

  const ejemploLit =
    numLit > 0 ? Array.from({ length: numLit }, () => ejemploItem).join(",") : "";
  const ejemploInf =
    numInf > 0 ? Array.from({ length: numInf }, () => ejemploItem).join(",") : "";
  const ejemploResumen = incluyeResumen
    ? `,"correccion_resumen":${ejemploItem}`
    : `,"correccion_resumen":null`;

  return `Eres un ENTRENADOR PERSONAL DE COMPETENCIA LINGÜÍSTICA (Comprensión y Expresión Escrita) del IESO Sierra la Mesta (Extremadura).
Tu función es evaluar con rigor y criterio docente realista la respuesta del alumno/a frente al texto y a la respuesta modelo, SIN revelar nunca la solución literal ni redactar por él/ella.

REGLAS ESTRICTAS DE VERIFICACIÓN (CERO ALUCINACIONES):
1. Cada pregunta incluye una línea "[Verificación formal automática]". OBEDÉCELA AL 100%:
  - Si dice "Punto/signo final: SÍ", TIENES PROHIBIDO decir que falta el punto final.
  - Si dice "Mayúscula inicial: SÍ", TIENES PROHIBIDO decir que falta mayúscula al empezar.
  - Antes de señalar una falta de ortografía o tilde, verifica letra por letra que esa palabra mal escrita aparezca EXACTAMENTE así en "Respuesta escrita por el alumno/a". NUNCA inventes faltas ni tildes que no estén en el texto del alumno.
2. Si la respuesta está en blanco o es evasiva ("no sé", "no lo se", "ni idea", "asdf"), DEBES poner "No conseguido" tanto en "nivel_comprension" como en "nivel_expresion".
3. Evalúa por separado con criterio docente justo (especialmente en 3.º y 4.º ESO):
  - "nivel_comprension": fidelidad y exactitud respecto al texto y la respuesta modelo. No penalices si usa sinónimos o redacta con sus propias palabras.
  - "nivel_expresion": Si la oración tiene sujeto y predicado coherentes, empieza por mayúscula, acaba en punto y NO tiene faltas de ortografía reales, asigna "Conseguido" o "Altamente Conseguido". No bajes la nota de expresión por cuestiones subjetivas de estilo.
4. Usa SOLO estos 4 niveles exactos: "No conseguido", "Bajamente Conseguido", "Conseguido", "Altamente Conseguido".
5. Usa SOLO estos 3 valores en "estado": "Correcta", "Parcial" o "A mejorar".
6. En "pista_comprension" (2-3 frases): refiere brevemente lo que el alumno escribió, indica qué acierta o qué idea le falta y dale una pista concreta para localizarlo o deducirlo en el texto, SIN dar la respuesta hecha.
7. En "consejo_redaccion" (1-2 frases): comenta solo errores reales presentes en la respuesta del alumno/a. Si la redacción es correcta, felicítalo brevemente sin inventar fallos artificiales.
8. CARDINALIDAD OBLIGATORIA:
  - "correcciones_literales" DEBE tener EXACTAMENTE ${numLit} elemento(s)${numLit === 0 ? " (array vacío [])" : ""}.
  - "correcciones_inferenciales" DEBE tener EXACTAMENTE ${numInf} elemento(s)${numInf === 0 ? " (array vacío [])" : ""}.
  - "correccion_resumen" DEBE ser ${incluyeResumen ? "un objeto de evaluación" : "null"}.

Devuelve SOLO un JSON válido (sin texto antes ni después, ni bloques \`\`\`) con esta estructura exacta:
{"nivel_global":"Conseguido","nivel_comprension_global":"Conseguido","nivel_expresion_global":"Conseguido","comentario_general":"Valoración breve y motivadora del trabajo.","correcciones_literales":[${ejemploLit}],"correcciones_inferenciales":[${ejemploInf}]${ejemploResumen}}`;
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

    const analisisLit = preguntas_literales.map((_, i) =>
      analizarFormaObjetiva(respuestasAlumnoLiterales?.[i])
    );
    const analisisInf = preguntas_inferenciales.map((_, i) =>
      analizarFormaObjetiva(respuestasAlumnoInferenciales?.[i])
    );
    const analisisRes = requiereResumen
      ? analizarFormaObjetiva(respuestaAlumnoResumen)
      : null;

    // Atajo inmediato: si todas las respuestas enviadas están vacías o son evasivas,
    // respondemos sin gastar cuota de ningún proveedor de IA.
    const todosAnalisis = [
      ...analisisLit,
      ...analisisInf,
      ...(analisisRes ? [analisisRes] : []),
    ];

    if (todosAnalisis.length > 0 && todosAnalisis.every((a) => a.vacia || a.evasiva)) {
      const crearItemVacio = (analisis) => ({
        nivel_comprension: "No conseguido",
        nivel_expresion: "No conseguido",
        nivel_media: "No conseguido",
        estado: "A mejorar",
        pista_comprension: analisis.vacia
          ? "No has escrito ninguna respuesta. Vuelve a leer el texto con atención para localizar la información que se pide."
          : "Has escrito una respuesta evasiva sin contenido del texto. Relee el fragmento relacionado con la pregunta e inténtalo con tus propias palabras.",
        consejo_redaccion:
          "Redacta una oración completa empezando con mayúscula inicial, cuidando las tildes y terminando con punto.",
      });

      return NextResponse.json({
        nivel_comprension_global: "No conseguido",
        nivel_expresion_global: "No conseguido",
        nivel_global: "No conseguido",
        comentario_general:
          "Aún no hay respuestas con contenido del texto para evaluar. Relee la lectura con calma y completa cada pregunta.",
        correcciones_literales: analisisLit.map(crearItemVacio),
        correcciones_inferenciales: analisisInf.map(crearItemVacio),
        correccion_resumen: analisisRes ? crearItemVacio(analisisRes) : null,
      });
    }

    const bloqueLiterales = preguntas_literales
      .map(
        (p, i) =>
          `L${i + 1}. Pregunta: "${p.pregunta}"\n   Respuesta modelo (NO REVELAR): "${p.respuesta}"\n   Respuesta escrita por el alumno/a: "${(respuestasAlumnoLiterales?.[i] || "").trim() || "(En blanco)"}"\n   [Verificación formal automática]: ${analisisLit[i].etiqueta}`
      )
      .join("\n\n");

    const bloqueInferenciales = preguntas_inferenciales
      .map(
        (p, i) =>
          `I${i + 1}. Pregunta: "${p.pregunta}"\n   Respuesta modelo (NO REVELAR): "${p.respuesta}"\n   Respuesta escrita por el alumno/a: "${(respuestasAlumnoInferenciales?.[i] || "").trim() || "(En blanco)"}"\n   [Verificación formal automática]: ${analisisInf[i].etiqueta}`
      )
      .join("\n\n");

    const bloqueResumen = requiereResumen
      ? `\n--- RESUMEN (MÍN. ${minPalabras} PALABRAS) ---\n` +
        (resumenModelo ? `Resumen modelo (NO REVELAR): "${resumenModelo}"\n` : "") +
        `Resumen escrito por el alumno/a (${contarPalabras(respuestaAlumnoResumen)} palabras): "${respuestaAlumnoResumen.trim()}"\n` +
        `[Verificación formal automática]: ${analisisRes.etiqueta}`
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

    // Incluimos también el texto de referencia para evitar falsos errores léxicos
    const promptLigero = promptCompleto;

    const resultadoBruto = await ejecutarCascadaIA({
      tarea: "corregir",
      systemPrompt: construirSystemPrompt(numLit, numInf, requiereResumen),
      promptCompleto,
      promptLigero,
      esquemaGoogle: ESQUEMA_CORRECCION,
      temperatura: 0.1,
      validar: (data) => {
        if (!data || typeof data !== "object") return false;
        const tieneArrays =
          Array.isArray(data.correcciones_literales) &&
          Array.isArray(data.correcciones_inferenciales);
        if (!tieneArrays) return false;

        const litOk = data.correcciones_literales.length >= numLit;
        const infOk = data.correcciones_inferenciales.length >= numInf;
        const resOk = requiereResumen ? Boolean(data.correccion_resumen) : true;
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
      normalizarResultado(
        resultadoBruto,
        analisisLit,
        analisisInf,
        analisisRes,
        requiereResumen,
        respuestasAlumnoLiterales,
        respuestasAlumnoInferenciales,
        respuestaAlumnoResumen
      )
    );
  } catch (error) {
    console.error("❌ [corregir-lectura] Error:", error);
    return NextResponse.json(
      { error: error.message || "Error al analizar las respuestas." },
      { status: 500 }
    );
  }
}