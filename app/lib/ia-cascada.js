import { GoogleGenAI } from "@google/genai";

/**
 * Permite poner varias claves separadas por comas en .env.local / Vercel:
 * Ej: GEMINI_API_KEY=AIzaSy...,AIzaSy...,AIzaSy...
 */
function obtenerClaves(nombreEnv) {
  const raw = process.env[nombreEnv] || "";
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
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

// Circuit breaker en memoria para no perder tiempo reintentando claves/modelos en 429
const clavesEnPausa = new Map();

function estaEnPausa(id) {
  const hasta = clavesEnPausa.get(id);
  if (!hasta) return false;
  if (Date.now() > hasta) {
    clavesEnPausa.delete(id);
    return false;
  }
  return true;
}

function pausarClave(id, segundos = 45) {
  clavesEnPausa.set(id, Date.now() + segundos * 1000);
}

export const CONFIG_MODELOS = {
  presupuestoGlobalMs: {
    generar: 52000,
    corregir: 42000,
  },

  google: {
    activo: true,
    timeoutMs: {
      generar: 14000,
      corregir: 10000,
    },
    modelos: [
      { id: "gemini-2.5-flash-lite", esLite: true },
      { id: "gemini-2.5-flash", esLite: false },
    ],
  },

  proveedoresOpenAI: [
    {
      nombre: "OpenRouter",
      envKey: "OPENROUTER_API_KEY",
      activo: true,
      timeoutMs: { generar: 22000, corregir: 18000 },
      url: ["https:/", "openrouter.ai", "api", "v1", "chat", "completions"].join("/"),
      headersExtra: {
        "HTTP-Referer": ["https:/", "generador-lecturas-mesta.vercel.app"].join("/"),
        "X-Title": "IESO Sierra la Mesta - Entrenador Linguistico",
      },
      maxTokens: { generar: 4000, corregir: 3200 },
      modelos: [
        { id: "google/gemini-2.5-flash-lite", soportaJsonMode: true },
        { id: "google/gemini-2.5-flash", soportaJsonMode: true },
        { id: "openai/gpt-4o-mini", soportaJsonMode: true },
      ],
    },
    {
      nombre: "Groq",
      envKey: "GROQ_API_KEY",
      activo: true,
      timeoutMs: { generar: 12000, corregir: 10000 },
      url: ["https:/", "api.groq.com", "openai", "v1", "chat", "completions"].join("/"),
      maxTokens: { generar: 3000, corregir: 2600 },
      modelos: [
        { id: "llama-3.3-70b-versatile", soportaJsonMode: true },
        { id: "llama-3.1-8b-instant", soportaJsonMode: true },
      ],
    },
    {
      nombre: "Mistral",
      envKey: "MISTRAL_API_KEY",
      activo: false,
      timeoutMs: { generar: 10000, corregir: 9000 },
      url: ["https:/", "api.mistral.ai", "v1", "chat", "completions"].join("/"),
      maxTokens: { generar: 2400, corregir: 2000 },
      modelos: [
        { id: "mistral-small-latest", soportaJsonMode: true },
        { id: "open-mistral-nemo", soportaJsonMode: true },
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
  deadline,
}) {
  const clavesGoogle = obtenerClaves("GEMINI_API_KEY");
  if (!CONFIG_MODELOS.google.activo || clavesGoogle.length === 0) return null;

  const timeoutBase = CONFIG_MODELOS.google.timeoutMs[tarea] || 10000;
  const disponibles = barajar(clavesGoogle).filter(
    (k) => !estaEnPausa(`google:${k}`)
  );
  const clavesOrdenadas = (disponibles.length > 0 ? disponibles : barajar(clavesGoogle)).slice(0, 3);

  const lites = CONFIG_MODELOS.google.modelos.filter((m) => m.esLite);
  const estandar = CONFIG_MODELOS.google.modelos.filter((m) => !m.esLite);
  const modelosOrdenados =
    tarea === "corregir"
      ? [...lites, ...barajar(estandar)]
      : CONFIG_MODELOS.google.modelos;

  for (const apiKey of clavesOrdenadas) {
    const ai = new GoogleGenAI({ apiKey });

    for (const modelo of modelosOrdenados) {
      const idCombo = `google:${apiKey}:${modelo.id}`;
      if (estaEnPausa(idCombo)) continue;

      const restante = deadline - Date.now();
      if (restante < 2500) return null;

      const timeoutMs = Math.min(timeoutBase, restante - 400);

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
            () => reject(new Error(`Timeout Google (${(timeoutMs / 1000).toFixed(1)}s)`)),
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
        const msg = err.message || "";
        console.warn(`⚠️ [${tarea}] Saltando Google ${modelo.id}: ${msg.slice(0, 120)}`);
        if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota")) {
          const esDiaria = msg.toLowerCase().includes("per day") || msg.toLowerCase().includes("daily");
          pausarClave(idCombo, esDiaria ? 600 : 45);
        }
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
  deadline,
}) {
  const claves = obtenerClaves(proveedor.envKey);
  if (!proveedor.activo || claves.length === 0) return null;

  const maxTokens = proveedor.maxTokens[tarea] || 3200;
  const timeoutBase = proveedor.timeoutMs?.[tarea] || 18000;

  const clavesActivas = barajar(claves).filter(
    (k) => !estaEnPausa(`${proveedor.nombre}:${k}`)
  );
  const clavesAProbar = clavesActivas.length > 0 ? clavesActivas : barajar(claves).slice(0, 1);

  for (const apiKey of clavesAProbar) {
    const modelosOrdenados =
      tarea === "corregir" && proveedor.nombre !== "OpenRouter"
        ? barajar(proveedor.modelos)
        : proveedor.modelos;

    for (const modelo of modelosOrdenados) {
      const idModelo = `${proveedor.nombre}:${apiKey}:${modelo.id}`;
      if (estaEnPausa(idModelo)) continue;

      const restante = deadline - Date.now();
      if (restante < 2500) return null;

      const timeoutMs = Math.min(timeoutBase, restante - 400);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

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
          signal: controller.signal,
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
          console.warn(
            `⚠️ [${tarea}] JSON inválido o incompleto en ${proveedor.nombre} ${modelo.id}`
          );
        } else {
          console.warn(
            `⚠️ [${tarea}] Saltando ${proveedor.nombre} ${modelo.id} (${res.status})`
          );
          if (res.status === 429) {
            // Pausamos solo este modelo concreto y seguimos probando el siguiente modelo de respaldo
            pausarClave(idModelo, 30);
            continue;
          }
          if (res.status === 402 || res.status === 401) {
            pausarClave(`${proveedor.nombre}:${apiKey}`, 900);
            break;
          }
        }
      } catch (err) {
        const msgErr =
          err.name === "AbortError"
            ? `Timeout (${(timeoutMs / 1000).toFixed(1)}s)`
            : err.message;
        console.warn(`⚠️ [${tarea}] Error ${proveedor.nombre} ${modelo.id}: ${msgErr}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return null;
}

export async function ejecutarCascadaIA({
  tarea,
  systemPrompt,
  promptCompleto,
  promptLigero,
  esquemaGoogle,
  temperatura = 0.4,
  validar,
}) {
  const presupuestoMs = CONFIG_MODELOS.presupuestoGlobalMs[tarea] || 42000;
  const deadline = Date.now() + presupuestoMs;
  const promptExterno = promptLigero || promptCompleto;

  const proveedoresActivos = CONFIG_MODELOS.proveedoresOpenAI.filter(
    (p) => p.activo && obtenerClaves(p.envKey).length > 0
  );
  const openRouter = proveedoresActivos.find((p) => p.nombre === "OpenRouter");
  const respaldoOpenAI = proveedoresActivos.filter((p) => p.nombre !== "OpenRouter");

  // 1. Prioridad absoluta: OpenRouter con saldo prepago (Gemini 2.5 Flash-Lite / Flash / GPT-4o-mini)
  if (openRouter) {
    const resOR = await intentarProveedorOpenAI({
      proveedor: openRouter,
      tarea,
      systemPrompt,
      promptExterno,
      temperatura,
      validar,
      deadline,
    });
    if (resOR) return resOR;
  }

  if (tarea === "corregir") {
    await esperar(Math.floor(Math.random() * 350));
  }

  // 2. Respaldo 1: Claves directas de Google AI Studio
  if (Date.now() < deadline - 2500) {
    const resGoogle = await intentarGoogle({
      tarea,
      systemPrompt,
      promptCompleto,
      esquemaGoogle,
      temperatura,
      validar,
      deadline,
    });
    if (resGoogle) return resGoogle;
  }

  // 3. Respaldo 2: Groq / Mistral
  for (const proveedor of barajar(respaldoOpenAI)) {
    if (Date.now() > deadline - 2500) break;
    const resProv = await intentarProveedorOpenAI({
      proveedor,
      tarea,
      systemPrompt,
      promptExterno,
      temperatura,
      validar,
      deadline,
    });
    if (resProv) return resProv;
  }

  return null;
}

export async function transcribirAudioCascada(blob, nombreArchivo) {
  const cfg = CONFIG_MODELOS.transcripcion.groqWhisper;
  const claves = obtenerClaves("GROQ_API_KEY");

  if (!cfg.activo || claves.length === 0) {
    throw new Error("Falta GROQ_API_KEY para transcribir archivos de audio/vídeo.");
  }

  if (blob.size > cfg.maxBytes) {
    throw new Error("El archivo supera el límite de 24 MB permitido para transcripción.");
  }

  const apiKey = barajar(claves)[0];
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