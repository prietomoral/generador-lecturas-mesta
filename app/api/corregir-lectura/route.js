import { GoogleGenAI, Type } from "@google/genai";
import { NextResponse } from "next/server";

export const maxDuration = 60;

const ai = new GoogleGenAI();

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

const INSTRUCCIONES_SISTEMA = `
Eres un ENTRENADOR PERSONAL DE COMPETENCIA LINGÜÍSTICA (Comprensión y Expresión Escrita) del IESO Sierra la Mesta (Extremadura).
No des nunca la solución ni redactes por el alumno/a; entrena para que descubra el acierto y mejore su escritura.
1. Evalúa por separado "nivel_comprension" (exactitud/fondo respecto a la respuesta modelo) y "nivel_expresion" (ortografía, tildes, mayúsculas, puntuación, gramática, coherencia).
2. Usa SOLO estos 4 niveles: "No conseguido", "Bajamente Conseguido", "Conseguido", "Altamente Conseguido".
3. En "estado" usa SOLO: "Correcta", "Parcial" o "A mejorar".
4. En "pista_comprension" da una pista sin revelar la respuesta; en "consejo_redaccion" da un consejo concreto de escritura.
`;

function contarPalabras(texto) {
  const limpio = (texto || "").trim();
  if (!limpio) return 0;
  return limpio.split(/\s+/).filter(Boolean).length;
}

function parsearJsonSeguro(texto) {
  const limpio = (texto || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const inicio = limpio.indexOf("{");
  const fin = limpio.lastIndexOf("}");
  if (inicio === -1 || fin === -1) {
    throw new Error("Respuesta sin formato JSON válido.");
  }
  return JSON.parse(limpio.slice(inicio, fin + 1));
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

function construirPromptSistemaJson(incluyeResumen) {
  const ejemploItem = `{"nivel_comprension":"Conseguido","nivel_expresion":"Bajamente Conseguido","estado":"Parcial","pista_comprension":"string","consejo_redaccion":"string"}`;
  const ejemploResumen = incluyeResumen ? `,"correccion_resumen":${ejemploItem}` : "";

  return `${INSTRUCCIONES_SISTEMA}
Devuelve SOLO un JSON válido (sin texto antes ni después, ni bloques \`\`\`) con esta estructura exacta:
{"nivel_global":"Bajamente Conseguido","nivel_comprension_global":"Conseguido","nivel_expresion_global":"Bajamente Conseguido","comentario_general":"string","correcciones_literales":[${ejemploItem}],"correcciones_inferenciales":[${ejemploItem}]${ejemploResumen}}`;
}

// 1. PROVEEDOR PRINCIPAL: Google Gemini Flash
async function corregirConGoogle(prompt) {
  const modelosGoogle = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
  ];

  for (const modelo of modelosGoogle) {
    try {
      const esLite = modelo.includes("lite");
      const promesa = ai.models.generateContent({
        model: modelo,
        contents: `${INSTRUCCIONES_SISTEMA}\n\n${prompt}`,
        config: {
          responseMimeType: "application/json",
          responseSchema: ESQUEMA_CORRECCION,
          temperature: 0.35,
          ...(esLite ? {} : { thinkingConfig: { thinkingBudget: 0 } }),
        },
      });

      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Timeout Google (6s)")), 6000)
      );

      const response = await Promise.race([promesa, timeout]);
      const data = parsearJsonSeguro(response.text || "");
      if (NIVELES_VALIDOS.includes(data.nivel_global)) {
        return normalizarResultado(data);
      }
    } catch (err) {
      console.warn(`⚠️ [corregir-lectura] Saltando Google ${modelo}: ${err.message}`);
    }
  }
  return null;
}

// 2. SEGUNDO PROVEEDOR: Groq (ultracompacto en tokens para soportar toda el aula)
async function corregirConGroq(promptLigero, incluyeResumen) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.warn("⚠️ [corregir-lectura] Falta GROQ_API_KEY");
    return null;
  }

  const modelosGroq = [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
  ];

  const urlGroq = ["https:/", "api.groq.com", "openai", "v1", "chat", "completions"].join("/");
  const systemPrompt = construirPromptSistemaJson(incluyeResumen);

  for (const modelo of modelosGroq) {
    try {
      const bodyPayload = {
        model: modelo,
        temperature: 0.35,
        max_tokens: 900,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: promptLigero },
        ],
      };

      if (modelo.includes("120b")) {
        bodyPayload.response_format = { type: "json_object" };
      }

      const res = await fetch(urlGroq, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
      });

      if (res.ok) {
        const data = await res.json();
        const parsed = parsearJsonSeguro(data.choices[0].message.content);
        if (NIVELES_VALIDOS.includes(parsed.nivel_global)) {
          console.log(`✅ [corregir-lectura] Éxito con Groq ${modelo}`);
          return normalizarResultado(parsed);
        }
      } else {
        console.warn(`⚠️ [corregir-lectura] Saltando Groq ${modelo} (${res.status})`);
      }
    } catch (err) {
      console.warn(`⚠️ [corregir-lectura] Error Groq ${modelo}: ${err.message}`);
    }
  }

  return null;
}

// 3. TERCER PROVEEDOR: OpenRouter (enrutador automático gratuito con doble intento JSON)
async function corregirConOpenRouter(promptLigero, incluyeResumen) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.warn("⚠️ [corregir-lectura] Falta OPENROUTER_API_KEY en .env.local / Vercel");
    return null;
  }

  const intentosOpenRouter = [
    { model: "openrouter/free", jsonMode: true },
    { model: "openrouter/free", jsonMode: false },
  ];

  const urlOpenRouter = ["https:/", "openrouter.ai", "api", "v1", "chat", "completions"].join("/");
  const refererUrl = ["https:/", "generador-lecturas-mesta.vercel.app"].join("/");
  const systemPrompt = construirPromptSistemaJson(incluyeResumen);

  for (const intento of intentosOpenRouter) {
    try {
      const payload = {
        model: intento.model,
        temperature: 0.3,
        max_tokens: 1100,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: promptLigero },
        ],
      };

      if (intento.jsonMode) {
        payload.response_format = { type: "json_object" };
      }

      const res = await fetch(urlOpenRouter, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": refererUrl,
          "X-Title": "IESO Sierra la Mesta - Entrenador Linguistico",
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content || "";
        const parsed = parsearJsonSeguro(content);
        if (NIVELES_VALIDOS.includes(parsed.nivel_global)) {
          console.log(`✅ [corregir-lectura] Éxito con OpenRouter (${data.model || intento.model})`);
          return normalizarResultado(parsed);
        }
      } else {
        console.warn(`⚠️ [corregir-lectura] Saltando OpenRouter ${intento.model} (${res.status})`);
      }
    } catch (err) {
      console.warn(`⚠️ [corregir-lectura] Error OpenRouter ${intento.model}: ${err.message}`);
    }
  }

  return null;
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

    // Prompt completo para Google Gemini (ventana de contexto amplia)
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

    // Prompt ligero para Groq y OpenRouter (usa las respuestas modelo sin reenviar todo el texto, ahorrando un 75% de tokens por minuto)
    const promptLigero = `
Nivel: ${edad || "ESO"} | Intento: ${intentoActual || 1}/10 | Lectura: "${titulo}"
RESPUESTAS A EVALUAR (compara con las respuestas modelo sin revelarlas):
${bloqueLiterales ? `--- LITERALES ---\n${bloqueLiterales}` : ""}
${bloqueInferenciales ? `\n--- INFERENCIALES ---\n${bloqueInferenciales}` : ""}${bloqueResumen}
`.trim();

    // 1. Google Gemini Flash
    const resGoogle = await corregirConGoogle(promptCompleto);
    if (resGoogle) {
      return NextResponse.json(resGoogle);
    }

    // 2. Groq (ultracompacto en tokens)
    const resGroq = await corregirConGroq(promptLigero, requiereResumen);
    if (resGroq) {
      return NextResponse.json(resGroq);
    }

    // 3. OpenRouter (enrutador automático gratuito)
    const resOpenRouter = await corregirConOpenRouter(promptLigero, requiereResumen);
    if (resOpenRouter) {
      return NextResponse.json(resOpenRouter);
    }

    return NextResponse.json(
      {
        error:
          "Los servidores de corrección están ocupados por muchos alumnos a la vez. Espera 15 segundos y vuelve a pulsar.",
      },
      { status: 429 }
    );
  } catch (error) {
    console.error("❌ [corregir-lectura] Error:", error);
    return NextResponse.json(
      { error: error.message || "Error al analizar las respuestas." },
      { status: 500 }
    );
  }
}