import { GoogleGenAI } from "@google/genai";

/**
 * Permite poner varias claves separadas por comas en .env.local / Vercel:
 * Ej: GEMINI_API_KEY=AIzaSy...,AIzaSy...
 */
function obtenerClaves(nombreEnv) {
  const raw = process.env[nombreEnv] || "";
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

function elegirAleatorio(lista) {
  if (!lista || lista.length === 0) return null;
  return lista[Math.floor(Math.random() * lista.length)];
}

function barajar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * ============================================================================
 * CONFIGURACIÓN CENTRALIZADA DE MODELOS Y PROVEEDORES DE IA
 * ============================================================================
 */
export const CONFIG_MODELOS = {
  google: {
    activo: true,
    timeoutMs: {
      generar: 6000,
      corregir: 4500,
    },
    modelos: [
      { id: "gemini-3.5-flash-lite", esLite: true },
      { id: "gemini-3.5-flash", esLite: false },
      { id: "gemini-3.6-flash", esLite: false },
      { id: "gemini-3.8-flash", esLite: false },
    ],
  },

  proveedoresOpenAI: [
    {
      nombre: "Groq",
      envKey: "GROQ_API_KEY",
      activo: true,
      url: ["https:/", "api.groq.com", "openai", "v1", "chat", "completions"].join("/"),
      maxTokens: { generar: 2000, corregir: 900 },
      modelos: [
        { id: "openai/gpt-oss-120b", soportaJsonMode: true },
        { id: "openai/gpt-oss-20b", soportaJsonMode: false },
        { id: "meta-llama/llama-4-scout-17b-16e-instruct", soportaJsonMode: true },
      ],
    },
    {
      nombre: "Mistral",
      envKey: "MISTRAL_API_KEY",
      activo: true,
      url: ["https:/", "api.mistral.ai", "v1", "chat", "completions"].join("/"),
      maxTokens: { generar: 2200, corregir: 950 },
      modelos: [
        { id: "mistral-small-latest", soportaJsonMode: true },
        { id: "open-mistral-nemo", soportaJsonMode: true },
      ],
    },
    {
      nombre: "OpenRouter",
      envKey: "OPENROUTER_API_KEY",
      activo: true,
      url: ["https:/", "openrouter.ai", "api", "v1", "chat", "completions"].join("/"),
      headersExtra: {
        "HTTP-Referer": ["https:/", "generador-lecturas-mesta.vercel.app"].join("/"),
        "X-Title": "IESO Sierra la Mesta - Entrenador Linguistico",
      },
      maxTokens: { generar: 4000, corregir: 1200 },
      modelos: [
        { id: "openrouter/free", soportaJsonMode: true },
        { id: "openrouter/free", soportaJsonMode: false },
        { id: "openrouter/free", soportaJsonMode: false },
      ],
    },
  ],

  transcripcion: {
    groqWhisper: {
      activo: true,
      url: ["https:/", "api.groq.com", "openai", "v1", "audio", "transcriptions"].join("/"),
      maxBytes: 24 * 1024 * 1024,
      idioma: "es",
      modelos: ["whisper-large-v3-turbo", "whisper-large-v3"],
    },
    supadata: {
      activo: true,
      urlBase: ["https:/", "api.supadata.ai", "v1", "youtube", "transcript"].join("/"),
      idiomasPreferidos: ["&lang=es", ""],
    },
  },
};

export function parsearJsonSeguro(texto) {
  const limpio = (texto || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const inicio = limpio.indexOf("{");
  const fin = limpio.lastIndexOf("}");
  if (inicio === -1 || fin === -1) {
    throw new Error("Respuesta sin formato JSON válido.");
  }

  const candidato = limpio
    .slice(inicio, fin + 1)
    .replace(/,\s*([}\]])/g, "$1");

  return JSON.parse(candidato);
}

async function intentarGoogle({
  tarea,
  systemPrompt,
  promptCompleto,
  esquemaGoogle,
  temperatura,
  validar,
}) {
  const clavesGoogle = obtenerClaves("GEMINI_API_KEY");
  if (!CONFIG_MODELOS.google.activo || clavesGoogle.length === 0) return null;

  const timeoutMs = CONFIG_MODELOS.google.timeoutMs[tarea] || 4500;
  const clavesOrdenadas = barajar(clavesGoogle);

  // Priorizar siempre los modelos lite (500 req/día) antes que los de 20 req/día
  const lites = CONFIG_MODELOS.google.modelos.filter((m) => m.esLite);
  const estandar = CONFIG_MODELOS.google.modelos.filter((m) => !m.esLite);
  const modelosOrdenados =
    tarea === "corregir"
      ? [...lites, ...barajar(estandar)]
      : CONFIG_MODELOS.google.modelos;

  for (const apiKey of clavesOrdenadas) {
    const ai = new GoogleGenAI({ apiKey });

    for (const modelo of modelosOrdenados) {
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
          setTimeout(
            () => reject(new Error(`Timeout Google (${timeoutMs / 1000}s)`)),
            timeoutMs
          )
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

  return null;
}

async function intentarProveedorOpenAI({
  proveedor,
  tarea,
  systemPrompt,
  promptExterno,
  temperatura,
  validar,
}) {
  const claves = obtenerClaves(proveedor.envKey);
  if (!proveedor.activo || claves.length === 0) return null;

  const maxTokens = proveedor.maxTokens[tarea] || 1200;
  const apiKey = elegirAleatorio(claves);

  const modelosOrdenados =
    tarea === "corregir" && proveedor.nombre !== "OpenRouter"
      ? barajar(proveedor.modelos)
      : proveedor.modelos;

  for (const modelo of modelosOrdenados) {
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

      const res = await fetch(proveedor.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          ...(proveedor.headersExtra || {}),
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = await res.json();
        const msg = data?.choices?.[0]?.message || {};
        const content = msg.content || msg.reasoning || "";
        const parsed = parsearJsonSeguro(content);
        if (validar(parsed)) {
          console.log(
            `✅ [${tarea}] Éxito con ${proveedor.nombre}: ${data.model || modelo.id}`
          );
          return parsed;
        }
      } else {
        console.warn(
          `⚠️ [${tarea}] Saltando ${proveedor.nombre} ${modelo.id} (${res.status})`
        );
        // Si Mistral devuelve 402 (sin plan gratuito activado), no probar el segundo modelo
        if (res.status === 402) break;
      }
    } catch (err) {
      console.warn(
        `⚠️ [${tarea}] Error ${proveedor.nombre} ${modelo.id}: ${err.message}`
      );
    }
  }

  return null;
}

/**
 * Ejecuta la cascada completa con reparto de carga y escalonado para toda un aula.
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

  if (tarea === "corregir") {
    await esperar(Math.floor(Math.random() * 1500));
  }

  const proveedoresActivos = CONFIG_MODELOS.proveedoresOpenAI.filter(
    (p) => p.activo && obtenerClaves(p.envKey).length > 0
  );
  const openRouter = proveedoresActivos.find((p) => p.nombre === "OpenRouter");
  const rapidos = proveedoresActivos.filter((p) => p.nombre !== "OpenRouter");

  const listaProveedores =
    tarea === "corregir"
      ? [...barajar(rapidos), ...(openRouter ? [openRouter] : [])]
      : [...rapidos, ...(openRouter ? [openRouter] : [])];

  const empezarPorGoogle =
    tarea !== "corregir" || rapidos.length === 0 || Math.random() < 0.65;

  if (empezarPorGoogle) {
    const resGoogle = await intentarGoogle({
      tarea,
      systemPrompt,
      promptCompleto,
      esquemaGoogle,
      temperatura,
      validar,
    });
    if (resGoogle) return resGoogle;
  }

  for (const proveedor of listaProveedores) {
    const resProv = await intentarProveedorOpenAI({
      proveedor,
      tarea,
      systemPrompt,
      promptExterno,
      temperatura,
      validar,
    });
    if (resProv) return resProv;
  }

  if (!empezarPorGoogle) {
    const resGoogle = await intentarGoogle({
      tarea,
      systemPrompt,
      promptCompleto,
      esquemaGoogle,
      temperatura,
      validar,
    });
    if (resGoogle) return resGoogle;
  }

  if (tarea === "corregir" && openRouter) {
    await esperar(800 + Math.floor(Math.random() * 1000));
    const resReintento = await intentarProveedorOpenAI({
      proveedor: openRouter,
      tarea,
      systemPrompt,
      promptExterno,
      temperatura,
      validar,
    });
    if (resReintento) return resReintento;
  }

  return null;
}

/**
 * Transcribe un archivo/blob de audio o vídeo en cascada usando los modelos Whisper configurados.
 */
export async function transcribirAudioCascada(blob, nombreArchivo) {
  const cfg = CONFIG_MODELOS.transcripcion.groqWhisper;
  const claves = obtenerClaves("GROQ_API_KEY");

  if (!cfg.activo || claves.length === 0) {
    throw new Error("Falta GROQ_API_KEY para transcribir archivos de audio/vídeo.");
  }

  if (blob.size > cfg.maxBytes) {
    throw new Error("El archivo supera el límite de 24 MB permitido para transcripción.");
  }

  const apiKey = elegirAleatorio(claves);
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