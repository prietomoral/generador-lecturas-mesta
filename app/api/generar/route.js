import { Type } from "@google/genai";
import { NextResponse } from "next/server";
import { ejecutarCascadaIA } from "../../lib/ia-cascada";

export const maxDuration = 60;

const ESQUEMA_LECTURA = {
  type: Type.OBJECT,
  properties: {
    titulo: { type: Type.STRING },
    texto: { type: Type.STRING },
    preguntas_literales: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          pregunta: { type: Type.STRING },
          respuesta: { type: Type.STRING },
        },
        required: ["pregunta", "respuesta"],
      },
    },
    preguntas_inferenciales: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          pregunta: { type: Type.STRING },
          respuesta: { type: Type.STRING },
        },
        required: ["pregunta", "respuesta"],
      },
    },
    resumen_modelo: { type: Type.STRING },
  },
  required: ["titulo", "texto", "preguntas_literales", "preguntas_inferenciales"],
};

const SYSTEM_PROMPT_GENERAR = `Eres un docente experto del IESO Sierra la Mesta. Responde ÚNICAMENTE con un objeto JSON válido (sin texto adicional ni bloques markdown) con esta estructura exacta:
{
  "titulo": "string",
  "texto": "string (organizado en varios párrafos separados por \\n\\n)",
  "preguntas_literales": [{ "pregunta": "string", "respuesta": "string" }],
  "preguntas_inferenciales": [{ "pregunta": "string", "respuesta": "string" }],
  "resumen_modelo": "string (opcional, si se solicita resumen)"
}`;

function normalizarParrafos(texto) {
  if (!texto || typeof texto !== "string") return "";
  return texto
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function POST(request) {
  try {
    const datos = await request.json();

    const esRefinamiento =
      datos.esRefinamiento === true &&
      datos.resultadoActual &&
      typeof datos.instruccionRefinamiento === "string" &&
      datos.instruccionRefinamiento.trim().length > 0;

    const esModoOral = datos.modoOrigen === "oral";
    const esTextoSubido =
      !esRefinamiento &&
      (datos.modoOrigen === "subir" || esModoOral) &&
      typeof datos.textoPropio === "string" &&
      datos.textoPropio.trim().length > 0;

    const textoOriginal = esTextoSubido ? datos.textoPropio.trim() : "";
    const tituloOriginal =
      esTextoSubido && typeof datos.tituloPropio === "string"
        ? datos.tituloPropio.trim()
        : "";

    const minPalabrasResumen = esRefinamiento
      ? Number(datos.resultadoActual?.resumen_min_palabras) || 0
      : datos.incluirResumen
      ? Math.max(10, Number(datos.minPalabrasResumen) || 60)
      : 0;

    const instruccionResumen =
      minPalabrasResumen > 0
        ? `\n- Además, genera en el campo "resumen_modelo" un resumen modelo completo y bien cohesionado en español de España que recoja las ideas principales del contenido y tenga al menos ${minPalabrasResumen} palabras.`
        : "";

    let prompt = "";

    if (esRefinamiento) {
      prompt = `
Actúa como un docente experto en comprensión lectora del IESO Sierra la Mesta (Extremadura, España).
Tienes esta actividad de lectura ya generada (para alumnado de ${datos.edad}):

--- ACTIVIDAD ACTUAL (JSON) ---
${JSON.stringify(datos.resultadoActual, null, 2)}
--- FIN ACTIVIDAD ACTUAL ---

INSTRUCCIÓN DE AJUSTE DEL DOCENTE:
"${datos.instruccionRefinamiento.trim()}"

REGLAS ESTRICTAS DE EDICIÓN:
1. Aplica ÚNICAMENTE los cambios solicitados por el docente en su instrucción (tono, extensión, vocabulario, enfoque de algún párrafo o ajuste en las preguntas).
2. Conserva intacto todo lo que el docente no haya pedido cambiar.
3. Si modificas el texto, asegúrate de que las respuestas modelo de las preguntas literales e inferenciales${
        minPalabrasResumen > 0
          ? ` y el "resumen_modelo" (con un mínimo de ${minPalabrasResumen} palabras)`
          : ""
      } sigan siendo 100% coherentes con el nuevo texto.
4. Mantén el texto dividido en párrafos claros separados por doble salto de línea (\\n\\n).
5. Devuelve el objeto JSON completo actualizado con la misma estructura exacta ("titulo", "texto", "preguntas_literales", "preguntas_inferenciales"${
        minPalabrasResumen > 0 ? `, "resumen_modelo"` : ""
      }).
`.trim();
    } else if (esTextoSubido) {
      const etiquetaFuente = esModoOral
        ? "TRANSCRIPCIÓN DE UN VÍDEO O AUDIO (COMPRENSIÓN ORAL)"
        : "TEXTO PROPIO";

      prompt = `
Actúa como un docente experto en comprensión ${esModoOral ? "oral y audiovisual" : "lectora"} del IESO Sierra la Mesta (Extremadura, España).
El docente ha proporcionado la siguiente ${etiquetaFuente} para trabajar con alumnado de ${datos.edad} (complejidad de preguntas: ${datos.dificultad}).

REGLAS ESTRICTAS:
1. NO inventes ni resumas ni alteres el contenido proporcionado. En el campo "texto" del JSON puedes devolver una cadena vacía "" o una breve confirmación, ya que el sistema conservará la transcripción/texto original.
2. ${
        tituloOriginal
          ? `Usa exactamente este título: "${tituloOriginal}".`
          : "Propón un título breve y adecuado al contenido."
      }
3. Elabora exactamente ${datos.numLiterales} preguntas literales (cuya respuesta aparezca explícitamente en el ${esModoOral ? "vídeo/audio" : "texto"} proporcionado) y ${datos.numInferenciales} preguntas inferenciales (que requieran deducir o interpretar la intención, tono, causas o conclusiones a partir de lo escuchado/leído), junto con su respuesta modelo en español de España.${instruccionResumen}

--- INICIO DEL CONTENIDO PROPORCIONADO ---
${textoOriginal}
--- FIN DEL CONTENIDO PROPORCIONADO ---
`.trim();
    } else {
      prompt = `
Actúa como un docente experto en comprensión lectora del IESO Sierra la Mesta (Extremadura, España). Genera una actividad en español de España con:
- Edad del alumnado: ${datos.edad}
- Tipo de texto: ${datos.tipoTexto}
- Dificultad: ${datos.dificultad}
- Extensión: ${datos.extension}
- Temática: ${datos.tematica}
- Saberes/Contenidos relacionados: ${datos.saberes || "Libres"}

REGLAS DE ESTRUCTURA Y PÁRRAFOS:
- Divide la lectura en varios párrafos claros y bien estructurados (entre 3 y 6 párrafos según la extensión, respetando los puntos y aparte).
- Separa cada párrafo usando obligatoriamente un doble salto de línea (\\n\\n). Nunca escribas el texto como un único bloque continuo.

Genera exactamente ${datos.numLiterales} preguntas literales (respuesta explícita en el texto) 
y ${datos.numInferenciales} preguntas inferenciales (requieren deducción).${instruccionResumen}
`.trim();
    }

    let resultado = await ejecutarCascadaIA({
      tarea: "generar",
      systemPrompt: SYSTEM_PROMPT_GENERAR,
      promptCompleto: prompt,
      esquemaGoogle: ESQUEMA_LECTURA,
      temperatura: 0.7,
      validar: (data) =>
        Boolean(data?.titulo && (data?.preguntas_literales || data?.preguntas_inferenciales)),
    });

    if (!resultado) {
      return NextResponse.json(
        {
          error:
            "Los servidores de IA están saturados en este momento. Espera 15 segundos y vuelve a pulsar Generar.",
        },
        { status: 429 }
      );
    }

    if (esTextoSubido) {
      resultado = {
        ...resultado,
        titulo: tituloOriginal || resultado.titulo || "Actividad de clase",
        texto: textoOriginal,
        ...(esModoOral && datos.mediaUrl
          ? { mediaUrl: datos.mediaUrl, mediaTipo: datos.mediaTipo }
          : {}),
        ...(minPalabrasResumen > 0
          ? {
              resumen_min_palabras: minPalabrasResumen,
              resumen_modelo: resultado.resumen_modelo || "",
            }
          : {}),
      };
    } else {
      resultado = {
        ...resultado,
        texto: normalizarParrafos(resultado.texto),
        ...(datos.resultadoActual?.mediaUrl
          ? {
              mediaUrl: datos.resultadoActual.mediaUrl,
              mediaTipo: datos.resultadoActual.mediaTipo,
            }
          : {}),
        ...(minPalabrasResumen > 0
          ? {
              resumen_min_palabras: minPalabrasResumen,
              resumen_modelo:
                resultado.resumen_modelo ?? datos.resultadoActual?.resumen_modelo ?? "",
            }
          : {}),
      };
    }

    return NextResponse.json(resultado);
  } catch (error) {
    console.error("❌ [generar-lectura] Error general:", error);
    return NextResponse.json(
      { error: error.message || "No se pudo generar la actividad en este momento." },
      { status: 500 }
    );
  }
}