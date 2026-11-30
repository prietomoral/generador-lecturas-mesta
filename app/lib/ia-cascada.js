import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI();

/**
 * ============================================================================
 * CONFIGURACIÓN CENTRALIZADA DE MODELOS Y PROVEEDORES DE IA
 * Añade, quita o reordena aquí cualquier modelo sin tocar el resto del código.
 * ============================================================================
 */
export const CONFIG_MODELOS = {
  google: {
    activo: true,
    timeoutMs: {
      generar: 6000,
      corregir: 6000,
    },
    modelos: [
      { id: "gemini-3.5-flash-lite", esLite: true },
      { id: "gemini-3.5-flash", esLite: false },
      { id: "gemini-3.6-flash", esLite: false },
      { id: "gemini-3.8-flash", esLite: false },
    ],
  },

  groq: {
    activo: true,
    url: ["https:/", "api.groq.com", "openai", "v1", "chat", "completions"].join("/"),
    maxTokens: {
      generar: 2000,
      corregir: 900,
    },
    modelos: [
      { id: "openai/gpt-oss-120b", soportaJsonMode: true },
      { id: "openai/gpt-oss-20b", soportaJsonMode: false },
    ],
  },

  openrouter: {
    activo: true,
    url: ["https:/", "openrouter.ai", "api", "v1", "chat", "completions"].join("/"),
    referer: ["https:/", "generador-lecturas-mesta.vercel.app"].join("/"),
    appName: "IESO Sierra la Mesta - Entrenador Linguistico",
    maxTokens: {
      generar: 4000, // Margen amplio para modelos razonadores
      corregir: 1100,
    },
    modelos: [
      { id: "openrouter/free", soportaJsonMode: true },
      { id: "openrouter/free", soportaJsonMode: false },
      { id: "openrouter/free", soportaJsonMode: false },
    ],
  },

  transcripcion: {
    groqWhisper: {
      activo: true,
      url: ["https:/", "api.groq.com", "openai", "v1", "audio", "transcriptions"].join("/"),
      maxBytes: 24 * 1024 * 1024, // 24 MB
      idioma: "es",
      modelos: [
        "whisper-large-v3-turbo",
        "whisper-large-v3",
      ],
    },
    supadata: {
      activo: true,
      urlBase: ["https:/", "api.supadata.ai", "v1", "youtube", "transcript"].join("/"),
      idiomasPreferidos: ["&lang=es", ""],
    },
  },
};

/**
 * Extrae y parsea un objeto JSON aunque venga rodeado de texto o bloques markdown.
 */
export function parsearJsonSeguro(texto) {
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

/**
 * Ejecuta la cascada completa de texto/JSON: Google Gemini -> Groq -> OpenRouter
 */
export async function ejecutarCascadaIA({
  tarea,
  systemPrompt,
  promptCompleto,
  promptLigero,
  esquemaGoogle,
  temperatura = 0.4,
  validar,
}) {
  const promptExterno = promptLigero || promptCompleto;

  // 1. GOOGLE GEMINI
  if (CONFIG_MODELOS.google.activo) {
    const timeoutMs = CONFIG_MODELOS.google.timeoutMs[tarea] || 6000;

    for (const modelo of CONFIG_MODELOS.google.modelos) {
      try {
        const promesa = ai.models.generateContent({
          model: modelo.id,
          contents: `${systemPrompt}\n\n${promptCompleto}`,
          config: {
            responseMimeType: "application/json",
            responseSchema: esquemaGoogle,
            temperature: temperatura,
            ...(modelo.esLite ? {} : { thinkingConfig: { thinkingBudget: 0 } }),
          },
        });

        const timeout = new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout Google (${timeoutMs / 1000}s)`)), timeoutMs)
        );

        const response = await Promise.race([promesa, timeout]);
        const parsed = parsearJsonSeguro(response.text || "");

        if (validar(parsed)) {
          console.log(`✅ [${tarea}] Éxito con Google: ${modelo.id}`);
          return parsed;
        }
      } catch (err) {
        console.warn(`⚠️ [${tarea}] Saltando Google ${modelo.id}: ${err.message}`);
      }
    }
  }

  // 2. GROQ
  if (CONFIG_MODELOS.groq.activo && process.env.GROQ_API_KEY) {
    const maxTokens = CONFIG_MODELOS.groq.maxTokens[tarea] || 1200;

    for (const modelo of CONFIG_MODELOS.groq.modelos) {
      try {
        const payload = {
          model: modelo.id,
          temperature: temperatura,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: promptExterno },
          ],
        };

        if (modelo.soportaJsonMode) {
          payload.response_format = { type: "json_object" };
        }

        const res = await fetch(CONFIG_MODELOS.groq.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
          },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const data = await res.json();
          const parsed = parsearJsonSeguro(data?.choices?.[0]?.message?.content || "");
          if (validar(parsed)) {
            console.log(`✅ [${tarea}] Éxito con Groq: ${modelo.id}`);
            return parsed;
          }
        } else {
          console.warn(`⚠️ [${tarea}] Saltando Groq ${modelo.id} (${res.status})`);
        }
      } catch (err) {
        console.warn(`⚠️ [${tarea}] Error Groq ${modelo.id}: ${err.message}`);
      }
    }
  }

  // 3. OPENROUTER
  if (CONFIG_MODELOS.openrouter.activo && process.env.OPENROUTER_API_KEY) {
    const maxTokens = CONFIG_MODELOS.openrouter.maxTokens[tarea] || 2000;

    for (const modelo of CONFIG_MODELOS.openrouter.modelos) {
      try {
        const payload = {
          model: modelo.id,
          temperature: temperatura,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: promptExterno },
          ],
        };

        if (modelo.soportaJsonMode) {
          payload.response_format = { type: "json_object" };
        }

        const res = await fetch(CONFIG_MODELOS.openrouter.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
            "HTTP-Referer": CONFIG_MODELOS.openrouter.referer,
            "X-Title": CONFIG_MODELOS.openrouter.appName,
          },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const data = await res.json();
          const msg = data?.choices?.[0]?.message || {};
          const content = msg.content || msg.reasoning || "";
          const parsed = parsearJsonSeguro(content);
          if (validar(parsed)) {
            console.log(`✅ [${tarea}] Éxito con OpenRouter: ${data.model || modelo.id}`);
            return parsed;
          }
        } else {
          console.warn(`⚠️ [${tarea}] Saltando OpenRouter ${modelo.id} (${res.status})`);
        }
      } catch (err) {
        console.warn(`⚠️ [${tarea}] Error OpenRouter ${modelo.id}: ${err.message}`);
      }
    }
  }

  return null;
}

/**
 * Transcribe un archivo/blob de audio o vídeo en cascada usando los modelos Whisper configurados.
 * Devuelve un array de segmentos de texto listos para agrupar en párrafos.
 */
export async function transcribirAudioCascada(blob, nombreArchivo) {
  const cfg = CONFIG_MODELOS.transcripcion.groqWhisper;
  const apiKey = process.env.GROQ_API_KEY;

  if (!cfg.activo || !apiKey) {
    throw new Error("Falta GROQ_API_KEY para transcribir archivos de audio/vídeo.");
  }

  if (blob.size > cfg.maxBytes) {
    throw new Error("El archivo supera el límite de 24 MB permitido para transcripción.");
  }

  let ultimoError = "No se pudo transcribir el archivo.";

  for (const modelo of cfg.modelos) {
    try {
      const fd = new FormData();
      fd.append("file", blob, nombreArchivo);
      fd.append("model", modelo);
      fd.append("language", cfg.idioma);
      fd.append("response_format", "verbose_json");

      const resWhisper = await fetch(cfg.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
      });

      if (resWhisper.ok) {
        const data = await resWhisper.json();
        const segmentos = Array.isArray(data.segments)
          ? data.segments.map((s) => s.text || "")
          : [data.text || ""];
        console.log(`✅ [transcribir] Éxito con Groq Whisper: ${modelo}`);
        return segmentos;
      }

      const errTxt = await resWhisper.text();
      ultimoError = `Error al transcribir con ${modelo} (${resWhisper.status}): ${errTxt}`;
      console.warn(`⚠️ [transcribir] Saltando ${modelo} (${resWhisper.status})`);
    } catch (err) {
      ultimoError = err.message;
      console.warn(`⚠️ [transcribir] Error en ${modelo}: ${err.message}`);
    }
  }

  throw new Error(ultimoError);
}