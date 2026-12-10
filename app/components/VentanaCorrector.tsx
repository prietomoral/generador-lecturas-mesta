"use client";

import React, { useState } from "react";
import { MediaTipo, Pregunta } from "../types/lectura";

interface CorreccionItem {
  nivel_comprension: string;
  nivel_expresion: string;
  nivel_media?: string;
  estado: "Correcta" | "Parcial" | "A mejorar" | string;
  pista_comprension: string;
  consejo_redaccion: string;
}

interface ResultadoCorreccion {
  nivel_global: string;
  nivel_comprension_global: string;
  nivel_expresion_global: string;
  comentario_general: string;
  correcciones_literales: CorreccionItem[];
  correcciones_inferenciales: CorreccionItem[];
  correccion_resumen?: CorreccionItem | null;
}

interface VentanaCorrectorProps {
  abierta: boolean;
  onCerrar: () => void;
  titulo: string;
  texto: string;
  edad: string;
  pdfPreviewUrl?: string | null;
  mediaUrl?: string | null;
  mediaTipo?: MediaTipo | null;
  preguntasLiterales: Pregunta[];
  preguntasInferenciales: Pregunta[];
  resumenMinPalabras?: number;
  resumenModelo?: string;
  bloqueoSecuencial?: boolean;
}

type PasoSecuencial =
  | { tipo: "literal"; indice: number; pregunta: Pregunta; etiqueta: string; clave: string }
  | { tipo: "inferencial"; indice: number; pregunta: Pregunta; etiqueta: string; clave: string }
  | { tipo: "resumen"; etiqueta: string; clave: string };

const MAX_INTENTOS_POR_PREGUNTA = 5;

const NIVELES_ESCALA = [
  "No conseguido",
  "Bajamente Conseguido",
  "Conseguido",
  "Altamente Conseguido",
];

function esNivelAprobadoParaAvanzar(nivel?: string): boolean {
  return (
    nivel === "Bajamente Conseguido" ||
    nivel === "Conseguido" ||
    nivel === "Altamente Conseguido"
  );
}

function esNivelPleno(nivel?: string): boolean {
  return nivel === "Conseguido" || nivel === "Altamente Conseguido";
}

function calcularMediaNiveles(nivelComp: string, nivelExpr: string): string {
  const idxComp = Math.max(0, NIVELES_ESCALA.indexOf(nivelComp));
  const idxExpr = Math.max(0, NIVELES_ESCALA.indexOf(nivelExpr));
  const mediaIdx = Math.floor((idxComp + idxExpr) / 2);
  return NIVELES_ESCALA[mediaIdx] || "No conseguido";
}

function contarPalabras(texto: string): number {
  const limpio = texto.trim();
  if (!limpio) return 0;
  return limpio.split(/\s+/).filter(Boolean).length;
}

export default function VentanaCorrector({
  abierta,
  onCerrar,
  titulo,
  texto,
  edad,
  pdfPreviewUrl,
  mediaUrl,
  mediaTipo,
  preguntasLiterales,
  preguntasInferenciales,
  resumenMinPalabras = 0,
  resumenModelo = "",
  bloqueoSecuencial = false,
}: VentanaCorrectorProps) {
  const [respLiterales, setRespLiterales] = useState<string[]>(() =>
    preguntasLiterales.map(() => "")
  );
  const [respInferenciales, setRespInferenciales] = useState<string[]>(() =>
    preguntasInferenciales.map(() => "")
  );
  const [respResumen, setRespResumen] = useState("");
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [evaluacion, setEvaluacion] = useState<ResultadoCorreccion | null>(null);
  const [vistaLectura, setVistaLectura] = useState<"original" | "texto">("original");
  const [avisoPegado, setAvisoPegado] = useState<string | null>(null);

  const [modoSecuencial, setModoSecuencial] = useState(bloqueoSecuencial);
  const [pasoActual, setPasoActual] = useState(0);
  const [intentosPorPaso, setIntentosPorPaso] = useState<Record<string, number>>({});

  if (!abierta) return null;

  const requiereResumen = resumenMinPalabras > 0;
  const palabrasActualesResumen = contarPalabras(respResumen);
  const resumenCumpleMinimo =
    !requiereResumen || palabrasActualesResumen >= resumenMinPalabras;
  const palabrasFaltantes = Math.max(0, resumenMinPalabras - palabrasActualesResumen);

  const pasosSecuenciales: PasoSecuencial[] = [
    ...preguntasLiterales.map((p, i) => ({
      tipo: "literal" as const,
      indice: i,
      pregunta: p,
      clave: `lit-${i}`,
      etiqueta: `Comprensión Literal · Pregunta ${i + 1} de ${preguntasLiterales.length}`,
    })),
    ...preguntasInferenciales.map((p, i) => ({
      tipo: "inferencial" as const,
      indice: i,
      pregunta: p,
      clave: `inf-${i}`,
      etiqueta: `Comprensión Inferencial · Pregunta ${i + 1} de ${preguntasInferenciales.length}`,
    })),
    ...(requiereResumen
      ? [
          {
            tipo: "resumen" as const,
            clave: "resumen",
            etiqueta: "Actividad Final · Redacción de Resumen",
          },
        ]
      : []),
  ];

  const indicePasoSeguro = Math.min(pasoActual, Math.max(0, pasosSecuenciales.length - 1));
  const pasoActivo = pasosSecuenciales[indicePasoSeguro];

  const parrafosTexto = (texto || "")
    .replace(/\\n/g, "\n")
    .split(/\r?\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const bloquearPegado = (
    e: React.ClipboardEvent<HTMLTextAreaElement> | React.DragEvent<HTMLTextAreaElement>
  ) => {
    e.preventDefault();
    setAvisoPegado(
      "🚫 No está permitido pegar texto. Redacta la respuesta con tus propias palabras."
    );
    setTimeout(() => setAvisoPegado(null), 4500);
  };

  const obtenerCorreccionPaso = (paso?: PasoSecuencial): CorreccionItem | null => {
    if (!paso || !evaluacion) return null;
    if (paso.tipo === "literal") {
      return evaluacion.correcciones_literales?.[paso.indice] || null;
    }
    if (paso.tipo === "inferencial") {
      return evaluacion.correcciones_inferenciales?.[paso.indice] || null;
    }
    return evaluacion.correccion_resumen || null;
  };

  const corrPasoActivo = obtenerCorreccionPaso(pasoActivo);
  const intentosPasoActivo = pasoActivo ? intentosPorPaso[pasoActivo.clave] || 0 : 0;
  const intentosAgotados = intentosPasoActivo >= MAX_INTENTOS_POR_PREGUNTA;

  const mediaPasoActivo = corrPasoActivo
    ? corrPasoActivo.nivel_media ||
      calcularMediaNiveles(corrPasoActivo.nivel_comprension, corrPasoActivo.nivel_expresion)
    : "No conseguido";

  // Permite avanzar si saca al menos "Bajamente Conseguido" O si ya agotó los 5 intentos
  const pasoActivoSuperado = Boolean(
    corrPasoActivo && esNivelAprobadoParaAvanzar(mediaPasoActivo)
  );
  const pasoActivoPleno = Boolean(
    corrPasoActivo &&
      esNivelPleno(corrPasoActivo.nivel_comprension) &&
      esNivelPleno(corrPasoActivo.nivel_expresion)
  );
  const puedeAvanzarPaso = pasoActivoSuperado || intentosAgotados;
  const esUltimoPaso = indicePasoSeguro >= pasosSecuenciales.length - 1;

  const manejarCorreccion = async () => {
    if (modoSecuencial && pasoActivo) {
      if (intentosAgotados) return;

      if (pasoActivo.tipo === "literal" && !respLiterales[pasoActivo.indice]?.trim()) {
        alert("Escribe tu respuesta antes de comprobarla con el entrenador.");
        return;
      }
      if (pasoActivo.tipo === "inferencial" && !respInferenciales[pasoActivo.indice]?.trim()) {
        alert("Escribe tu respuesta razonada antes de comprobarla con el entrenador.");
        return;
      }
      if (pasoActivo.tipo === "resumen" && !resumenCumpleMinimo) {
        alert(
          `El resumen es obligatorio y debe tener al menos ${resumenMinPalabras} palabras (llevas ${palabrasActualesResumen}).`
        );
        return;
      }
    } else {
      if (requiereResumen && !resumenCumpleMinimo) {
        alert(
          `El resumen es obligatorio y debe tener al menos ${resumenMinPalabras} palabras (llevas ${palabrasActualesResumen}).`
        );
        return;
      }

      const hayAlgunaRespuesta =
        respLiterales.some((r) => r.trim().length > 0) ||
        respInferenciales.some((r) => r.trim().length > 0) ||
        (requiereResumen && respResumen.trim().length > 0);

      if (!hayAlgunaRespuesta) {
        alert("Escribe al menos una respuesta antes de pedir ayuda al entrenador.");
        return;
      }
    }

    const siguienteIntentoPaso = pasoActivo ? intentosPasoActivo + 1 : 1;
    setCorrigiendo(true);
    if (!modoSecuencial) {
      setEvaluacion(null);
    }

    try {
      const payload =
        modoSecuencial && pasoActivo
          ? {
              titulo,
              texto,
              edad,
              intentoActual: siguienteIntentoPaso,
              preguntas_literales:
                pasoActivo.tipo === "literal" ? [pasoActivo.pregunta] : [],
              preguntas_inferenciales:
                pasoActivo.tipo === "inferencial" ? [pasoActivo.pregunta] : [],
              respuestasAlumnoLiterales:
                pasoActivo.tipo === "literal" ? [respLiterales[pasoActivo.indice] || ""] : [],
              respuestasAlumnoInferenciales:
                pasoActivo.tipo === "inferencial"
                  ? [respInferenciales[pasoActivo.indice] || ""]
                  : [],
              resumenMinPalabras: pasoActivo.tipo === "resumen" ? resumenMinPalabras : 0,
              resumenModelo: pasoActivo.tipo === "resumen" ? resumenModelo : "",
              respuestaAlumnoResumen: pasoActivo.tipo === "resumen" ? respResumen : undefined,
            }
          : {
              titulo,
              texto,
              edad,
              intentoActual: 1,
              preguntas_literales: preguntasLiterales,
              preguntas_inferenciales: preguntasInferenciales,
              respuestasAlumnoLiterales: respLiterales,
              respuestasAlumnoInferenciales: respInferenciales,
              resumenMinPalabras,
              resumenModelo,
              respuestaAlumnoResumen: requiereResumen ? respResumen : undefined,
            };

      const res = await fetch("/api/corregir-lectura", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const rawText = await res.text();
      let data: ResultadoCorreccion & { error?: string };
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(
          `El servidor devolvió estado ${res.status}. Asegúrate de que el archivo se llame app/api/corregir-lectura/route.js`
        );
      }

      if (!res.ok || data.error) {
        throw new Error(data.error || "No se pudo evaluar la respuesta.");
      }

      if (modoSecuencial && pasoActivo) {
        setIntentosPorPaso((prev) => ({
          ...prev,
          [pasoActivo.clave]: siguienteIntentoPaso,
        }));

        setEvaluacion((prev) => {
          const base: ResultadoCorreccion = prev || {
            nivel_global: data.nivel_global,
            nivel_comprension_global: data.nivel_comprension_global,
            nivel_expresion_global: data.nivel_expresion_global,
            comentario_general: data.comentario_general,
            correcciones_literales: [],
            correcciones_inferenciales: [],
            correccion_resumen: null,
          };

          const nuevasLit = [...(base.correcciones_literales || [])];
          const nuevasInf = [...(base.correcciones_inferenciales || [])];
          let nuevoRes = base.correccion_resumen || null;

          if (pasoActivo.tipo === "literal" && data.correcciones_literales?.[0]) {
            nuevasLit[pasoActivo.indice] = data.correcciones_literales[0];
          } else if (pasoActivo.tipo === "inferencial" && data.correcciones_inferenciales?.[0]) {
            nuevasInf[pasoActivo.indice] = data.correcciones_inferenciales[0];
          } else if (pasoActivo.tipo === "resumen" && data.correccion_resumen) {
            nuevoRes = data.correccion_resumen;
          }

          return {
            ...base,
            nivel_global: data.nivel_global,
            nivel_comprension_global: data.nivel_comprension_global,
            nivel_expresion_global: data.nivel_expresion_global,
            comentario_general: data.comentario_general,
            correcciones_literales: nuevasLit,
            correcciones_inferenciales: nuevasInf,
            correccion_resumen: nuevoRes,
          };
        });
      } else {
        setEvaluacion(data);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error inesperado al analizar.";
      alert("Error: " + msg);
    } finally {
      setCorrigiendo(false);
    }
  };

  const estiloNivel = (nivel: string) => {
    switch (nivel) {
      case "Altamente Conseguido":
        return "bg-emerald-100 text-emerald-950 border-emerald-400";
      case "Conseguido":
        return "bg-teal-100 text-teal-950 border-teal-400";
      case "Bajamente Conseguido":
        return "bg-amber-100 text-amber-950 border-amber-400";
      default:
        return "bg-rose-100 text-rose-950 border-rose-400";
    }
  };

  const renderBloqueFeedbackEstructurado = (
    corr: CorreccionItem,
    subtituloComp: string,
    subtituloExpr: string
  ) => {
    const mediaItem =
      corr.nivel_media ||
      calcularMediaNiveles(corr.nivel_comprension, corr.nivel_expresion);

    return (
      <div className="space-y-3 pt-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-blue-50/90 border border-blue-200 rounded-xl p-3.5 flex flex-col justify-between gap-3 text-blue-950">
            <div className="text-xs sm:text-sm leading-relaxed">
              <strong className="block text-blue-900 mb-1">
                🧭 {subtituloComp}
              </strong>
              <p>{corr.pista_comprension}</p>
            </div>
            <div className="pt-2.5 border-t border-blue-200/80 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-blue-900">
                Indicador de logro:
              </span>
              <span
                className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full border ${estiloNivel(
                  corr.nivel_comprension
                )}`}
              >
                {corr.nivel_comprension}
              </span>
            </div>
          </div>

          <div className="bg-indigo-50/90 border border-indigo-200 rounded-xl p-3.5 flex flex-col justify-between gap-3 text-indigo-950">
            <div className="text-xs sm:text-sm leading-relaxed">
              <strong className="block text-indigo-900 mb-1">
                ✍️ {subtituloExpr}
              </strong>
              <p>{corr.consejo_redaccion}</p>
            </div>
            <div className="pt-2.5 border-t border-indigo-200/80 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-indigo-900">
                Indicador de logro:
              </span>
              <span
                className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full border ${estiloNivel(
                  corr.nivel_expresion
                )}`}
              >
                {corr.nivel_expresion}
              </span>
            </div>
          </div>
        </div>

        <div className="bg-slate-100 border border-slate-300 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-bold text-slate-800">
            ⚖️ Valoración media de la respuesta (Comprensión + Expresión):
          </span>
          <span
            className={`text-xs font-extrabold px-3 py-1 rounded-full border ${estiloNivel(
              mediaItem
            )}`}
          >
            {mediaItem}
          </span>
        </div>
      </div>
    );
  };

  const deshabilitarBotonEnviar =
    corrigiendo ||
    (modoSecuencial
      ? intentosAgotados || (pasoActivo?.tipo === "resumen" && !resumenCumpleMinimo)
      : !resumenCumpleMinimo);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5 print:hidden">
      <div className="bg-white w-full max-w-6xl h-[92vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Cabecera de la Ventana */}
        <div className="bg-gradient-to-r from-indigo-950 to-blue-900 text-white px-6 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <span className="text-xs uppercase tracking-wider font-bold text-indigo-200 block">
              DialectIA · IESO Sierra la Mesta · Entrenador de Competencia Lingüística — Programa NEXO
            </span>
            <h2 className="text-base sm:text-xl font-extrabold truncate mt-0.5">
              Entrenamiento Interactivo: {titulo}
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            {bloqueoSecuencial ? (
              <span className="bg-white/15 border border-white/25 text-white px-3.5 py-1.5 rounded-xl text-xs font-bold">
                🔒 Bloqueo secuencial activo
              </span>
            ) : (
              <div className="inline-flex bg-black/25 p-1 rounded-xl border border-white/20 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setModoSecuencial(true)}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    modoSecuencial
                      ? "bg-white text-indigo-950 shadow-xs"
                      : "text-indigo-100 hover:text-white"
                  }`}
                >
                  🎯 Paso a paso
                </button>
                <button
                  type="button"
                  onClick={() => setModoSecuencial(false)}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    !modoSecuencial
                      ? "bg-white text-indigo-950 shadow-xs"
                      : "text-indigo-100 hover:text-white"
                  }`}
                >
                  📋 Vista libre
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onCerrar}
              className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-bold transition cursor-pointer"
            >
              ✕ Cerrar
            </button>
          </div>
        </div>

        {/* Cuerpo dividido en 2 columnas */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Columna Izquierda */}
          <div className="lg:col-span-5 bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-200 p-6 overflow-y-auto flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                {mediaUrl ? "Recurso audiovisual" : "Documento de lectura"}
              </h3>
              {!mediaUrl && pdfPreviewUrl && (
                <div className="inline-flex bg-slate-200/90 p-1 rounded-xl text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setVistaLectura("original")}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      vistaLectura === "original"
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "text-slate-700 hover:text-slate-950"
                    }`}
                  >
                    📑 PDF original
                  </button>
                  <button
                    type="button"
                    onClick={() => setVistaLectura("texto")}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      vistaLectura === "texto"
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "text-slate-700 hover:text-slate-950"
                    }`}
                  >
                    📝 Texto
                  </button>
                </div>
              )}
            </div>

            <h4 className="text-lg sm:text-xl font-extrabold text-slate-900 mb-4 leading-snug">
              {titulo}
            </h4>

            {mediaUrl ? (
              <div className="space-y-3">
                {mediaTipo === "youtube" && (
                  <div className="w-full aspect-video rounded-2xl overflow-hidden border border-slate-300 bg-black shadow-inner">
                    <iframe
                      src={mediaUrl}
                      title={titulo}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="w-full h-full"
                    />
                  </div>
                )}
                {mediaTipo === "video" && (
                  <video
                    controls
                    src={mediaUrl}
                    className="w-full rounded-2xl border border-slate-300 bg-black"
                  />
                )}
                {mediaTipo === "audio" && (
                  <div className="bg-white border border-teal-200 rounded-2xl p-4">
                    <audio controls src={mediaUrl} className="w-full" />
                  </div>
                )}
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Escucha o visualiza el fragmento tantas veces como necesites y responde a las actividades de la derecha.
                </p>
              </div>
            ) : pdfPreviewUrl && vistaLectura === "original" ? (
              <div className="flex-1 min-h-[360px] rounded-2xl overflow-hidden border border-slate-300 bg-slate-200 shadow-inner">
                <iframe
                  src={`${pdfPreviewUrl}#toolbar=1&navpanes=0`}
                  title="PDF original en entrenador"
                  className="w-full h-full"
                />
              </div>
            ) : (
              <div className="space-y-4 text-base leading-7 text-slate-800 text-justify">
                {parrafosTexto.map((parrafo, idx) => (
                  <p key={idx} className="indent-4">
                    {parrafo}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Columna Derecha */}
          <div className="lg:col-span-7 p-6 overflow-y-auto space-y-6 bg-white">
            {avisoPegado && (
              <div className="bg-rose-50 border-2 border-rose-300 text-rose-950 rounded-2xl px-4 py-3 text-xs sm:text-sm font-bold shadow-xs">
                {avisoPegado}
              </div>
            )}

            {/* MODO SECUENCIAL POR DOMINIO */}
            {modoSecuencial && pasoActivo ? (
              <div className="space-y-5">
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs sm:text-sm font-bold text-slate-800">
                    <span>
                      🎯 Avance secuencial · Paso {indicePasoSeguro + 1} de{" "}
                      {pasosSecuenciales.length}
                    </span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold border ${
                          intentosAgotados
                            ? "bg-rose-100 text-rose-900 border-rose-300"
                            : "bg-white text-slate-800 border-slate-300"
                        }`}
                      >
                        Intentos: {intentosPasoActivo}/{MAX_INTENTOS_POR_PREGUNTA}
                      </span>
                      <span className="text-indigo-700">
                        {Math.round(((indicePasoSeguro + 1) / pasosSecuenciales.length) * 100)}%
                      </span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-200 h-2.5 rounded-full overflow-hidden">
                    <div
                      className="bg-indigo-600 h-full transition-all duration-300"
                      style={{
                        width: `${((indicePasoSeguro + 1) / pasosSecuenciales.length) * 100}%`,
                      }}
                    />
                  </div>
                  <p className="text-xs text-slate-600">
                    Alcanza al menos <strong>Bajamente Conseguido</strong> para desbloquear la siguiente pregunta (dispones de un máximo de <strong>{MAX_INTENTOS_POR_PREGUNTA} correcciones</strong> por pregunta).
                  </p>
                </div>

                {pasoActivo.tipo === "literal" && (
                  <div className="border-2 border-blue-200 rounded-2xl p-5 space-y-3.5 bg-blue-50/25">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-blue-900 bg-blue-100 inline-block px-3 py-1 rounded-xl">
                      {pasoActivo.etiqueta}
                    </span>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                      {pasoActivo.indice + 1}. {pasoActivo.pregunta.pregunta}
                    </label>
                    <textarea
                      rows={3}
                      disabled={intentosAgotados}
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder="Redacta una oración completa con tus propias palabras (pegar deshabilitado)..."
                      value={respLiterales[pasoActivo.indice] || ""}
                      onChange={(e) => {
                        const copia = [...respLiterales];
                        copia[pasoActivo.indice] = e.target.value;
                        setRespLiterales(copia);
                      }}
                      className="w-full bg-white disabled:bg-slate-100 disabled:text-slate-600 border border-slate-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                    />
                    {corrPasoActivo &&
                      renderBloqueFeedbackEstructurado(
                        corrPasoActivo,
                        "Comprensión (fondo y contenido):",
                        "Expresión escrita (ortografía, gramática y coherencia):"
                      )}
                  </div>
                )}

                {pasoActivo.tipo === "inferencial" && (
                  <div className="border-2 border-indigo-200 rounded-2xl p-5 space-y-3.5 bg-indigo-50/25">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-900 bg-indigo-100 inline-block px-3 py-1 rounded-xl">
                      {pasoActivo.etiqueta}
                    </span>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                      {pasoActivo.indice + 1}. {pasoActivo.pregunta.pregunta}
                    </label>
                    <textarea
                      rows={3}
                      disabled={intentosAgotados}
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder="Redacta tu respuesta razonada con tus propias palabras (pegar deshabilitado)..."
                      value={respInferenciales[pasoActivo.indice] || ""}
                      onChange={(e) => {
                        const copia = [...respInferenciales];
                        copia[pasoActivo.indice] = e.target.value;
                        setRespInferenciales(copia);
                      }}
                      className="w-full bg-white disabled:bg-slate-100 disabled:text-slate-600 border border-slate-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                    />
                    {corrPasoActivo &&
                      renderBloqueFeedbackEstructurado(
                        corrPasoActivo,
                        "Comprensión (fondo y deducción):",
                        "Expresión escrita (ortografía, gramática y coherencia):"
                      )}
                  </div>
                )}

                {pasoActivo.tipo === "resumen" && (
                  <div className="border-2 border-amber-200 rounded-2xl p-5 space-y-3.5 bg-amber-50/35">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-amber-950 bg-amber-100 inline-block px-3 py-1 rounded-xl">
                        {pasoActivo.etiqueta}
                      </span>
                      <span
                        className={`text-xs font-extrabold px-3 py-1 rounded-full border ${
                          resumenCumpleMinimo
                            ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                            : "bg-amber-100 text-amber-950 border-amber-300"
                        }`}
                      >
                        {palabrasActualesResumen} / {resumenMinPalabras} palabras{" "}
                        {resumenCumpleMinimo ? "✓" : `(faltan ${palabrasFaltantes})`}
                      </span>
                    </div>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                      Redacta con tus propias palabras un resumen completo del texto (mínimo{" "}
                      {resumenMinPalabras} palabras):
                    </label>
                    <textarea
                      rows={5}
                      disabled={intentosAgotados}
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder={`Escribe aquí tu resumen con tus propias palabras (mínimo ${resumenMinPalabras} palabras, pegar deshabilitado)...`}
                      value={respResumen}
                      onChange={(e) => setRespResumen(e.target.value)}
                      className="w-full bg-white disabled:bg-slate-100 disabled:text-slate-600 border border-amber-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                    />
                    {!resumenCumpleMinimo && (
                      <p className="text-xs sm:text-sm font-bold text-amber-950">
                        ⚠️ Requisito obligatorio: escribe al menos {palabrasFaltantes}{" "}
                        {palabrasFaltantes === 1 ? "palabra más" : "palabras más"} para habilitar la corrección.
                      </p>
                    )}
                    {corrPasoActivo &&
                      renderBloqueFeedbackEstructurado(
                        corrPasoActivo,
                        "Comprensión (síntesis de ideas principales):",
                        "Expresión escrita (ortografía, puntuación y cohesión):"
                      )}
                  </div>
                )}

                {/* Controles de avance secuencial */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    disabled={indicePasoSeguro === 0}
                    onClick={() => setPasoActual((p) => Math.max(0, p - 1))}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs sm:text-sm font-bold text-slate-800 cursor-pointer"
                  >
                    ⬅️ Pregunta anterior
                  </button>

                  {puedeAvanzarPaso ? (
                    esUltimoPaso ? (
                      <div className="px-4 py-2.5 rounded-xl bg-emerald-100 border border-emerald-400 text-emerald-950 text-xs sm:text-sm font-extrabold">
                        {pasoActivoPleno
                          ? "🏆 ¡Actividad completada con dominio!"
                          : "🏁 ¡Actividad finalizada!"}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setPasoActual((p) => Math.min(pasosSecuenciales.length - 1, p + 1))
                        }
                        className="px-5 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-600 text-white text-xs sm:text-sm font-extrabold shadow-sm transition cursor-pointer"
                      >
                        {pasoActivoPleno
                          ? "✅ Dominado · Siguiente pregunta ➡️"
                          : pasoActivoSuperado
                          ? "👍 Superado · Siguiente pregunta ➡️"
                          : "⏭️ 5 correcciones completadas · Siguiente pregunta ➡️"}
                      </button>
                    )
                  ) : (
                    <span className="text-xs sm:text-sm font-semibold text-slate-600">
                      🔒 Alcanza al menos <strong>Bajamente Conseguido</strong> para avanzar (quedan{" "}
                      <strong>{MAX_INTENTOS_POR_PREGUNTA - intentosPasoActivo}</strong>{" "}
                      {MAX_INTENTOS_POR_PREGUNTA - intentosPasoActivo === 1
                        ? "corrección"
                        : "correcciones"}
                      )
                    </span>
                  )}
                </div>
              </div>
            ) : (
              /* VISTA COMPLETA (TODAS LAS PREGUNTAS) */
              <>
                {evaluacion && (() => {
                  const mediaGlobal = calcularMediaNiveles(
                    evaluacion.nivel_comprension_global,
                    evaluacion.nivel_expresion_global
                  );
                  return (
                    <div className="border-2 border-slate-300 bg-slate-50/80 rounded-2xl p-5 space-y-3.5">
                      <h4 className="text-base sm:text-lg font-extrabold text-slate-900">
                        Resultados Globales de la Actividad
                      </h4>

                      <p className="text-sm sm:text-base leading-relaxed text-slate-700">
                        {evaluacion.comentario_general}
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="bg-white border border-blue-200 rounded-xl p-3.5 flex flex-col justify-between gap-2.5">
                          <div>
                            <div className="text-xs font-extrabold uppercase tracking-wider text-blue-900">
                              1. {mediaUrl ? "Comprensión Oral" : "Comprensión Lectora"} (Fondo)
                            </div>
                            <p className="text-xs sm:text-sm text-slate-600 mt-1">
                              Exactitud, localización y deducción de ideas del contenido.
                            </p>
                          </div>
                          <div className="pt-2.5 border-t border-blue-100 flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-blue-900">
                              Indicador:
                            </span>
                            <span
                              className={`text-xs font-extrabold px-3 py-0.5 rounded-full border ${estiloNivel(
                                evaluacion.nivel_comprension_global
                              )}`}
                            >
                              {evaluacion.nivel_comprension_global}
                            </span>
                          </div>
                        </div>

                        <div className="bg-white border border-indigo-200 rounded-xl p-3.5 flex flex-col justify-between gap-2.5">
                          <div>
                            <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-900">
                              2. Expresión Escrita / Redacción (Forma)
                            </div>
                            <p className="text-xs sm:text-sm text-slate-600 mt-1">
                              Ortografía, gramática, puntuación y coherencia textual.
                            </p>
                          </div>
                          <div className="pt-2.5 border-t border-indigo-100 flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-indigo-900">
                              Indicador:
                            </span>
                            <span
                              className={`text-xs font-extrabold px-3 py-0.5 rounded-full border ${estiloNivel(
                                evaluacion.nivel_expresion_global
                              )}`}
                            >
                              {evaluacion.nivel_expresion_global}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="bg-white border-2 border-slate-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-900 block">
                            Valoración General (Media de Comprensión y Expresión)
                          </span>
                          <span className="text-xs text-slate-600">
                            Calculada a partir de los dos indicadores independientes
                          </span>
                        </div>
                        <span
                          className={`px-3.5 py-1 rounded-full text-xs sm:text-sm font-extrabold border ${estiloNivel(
                            mediaGlobal
                          )}`}
                        >
                          {mediaGlobal}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {preguntasLiterales.length > 0 && (
                  <div className="space-y-3.5">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-blue-900 bg-blue-100 inline-block px-3.5 py-1.5 rounded-xl">
                      1. Comprensión Literal
                    </h4>
                    {preguntasLiterales.map((item, idx) => {
                      const corr = evaluacion?.correcciones_literales?.[idx];
                      return (
                        <div
                          key={idx}
                          className="border border-slate-200 rounded-2xl p-4 space-y-3 bg-slate-50/60"
                        >
                          <label className="block text-base font-bold text-slate-900 leading-snug">
                            {idx + 1}. {item.pregunta}
                          </label>
                          <textarea
                            rows={2}
                            onPaste={bloquearPegado}
                            onDrop={bloquearPegado}
                            placeholder="Redacta una oración completa (pegar deshabilitado)..."
                            value={respLiterales[idx] || ""}
                            onChange={(e) => {
                              const copia = [...respLiterales];
                              copia[idx] = e.target.value;
                              setRespLiterales(copia);
                            }}
                            className="w-full bg-white border border-slate-300 rounded-xl p-3 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                          />
                          {corr &&
                            renderBloqueFeedbackEstructurado(
                              corr,
                              "Comprensión (fondo y contenido):",
                              "Expresión escrita (ortografía, gramática y coherencia):"
                            )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {preguntasInferenciales.length > 0 && (
                  <div className="space-y-3.5">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-900 bg-indigo-100 inline-block px-3.5 py-1.5 rounded-xl">
                      2. Comprensión Inferencial
                    </h4>
                    {preguntasInferenciales.map((item, idx) => {
                      const corr = evaluacion?.correcciones_inferenciales?.[idx];
                      return (
                        <div
                          key={idx}
                          className="border border-slate-200 rounded-2xl p-4 space-y-3 bg-slate-50/60"
                        >
                          <label className="block text-base font-bold text-slate-900 leading-snug">
                            {idx + 1}. {item.pregunta}
                          </label>
                          <textarea
                            rows={2}
                            onPaste={bloquearPegado}
                            onDrop={bloquearPegado}
                            placeholder="Redacta tu respuesta razonada (pegar deshabilitado)..."
                            value={respInferenciales[idx] || ""}
                            onChange={(e) => {
                              const copia = [...respInferenciales];
                              copia[idx] = e.target.value;
                              setRespInferenciales(copia);
                            }}
                            className="w-full bg-white border border-slate-300 rounded-xl p-3 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                          />
                          {corr &&
                            renderBloqueFeedbackEstructurado(
                              corr,
                              "Comprensión (fondo y deducción):",
                              "Expresión escrita (ortografía, gramática y coherencia):"
                            )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {requiereResumen && (
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-950 bg-amber-100 inline-block px-3.5 py-1.5 rounded-xl">
                        3. Redacción de Resumen (Obligatorio)
                      </h4>
                      <span
                        className={`text-xs font-extrabold px-3 py-1 rounded-full border ${
                          resumenCumpleMinimo
                            ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                            : "bg-amber-100 text-amber-950 border-amber-300"
                        }`}
                      >
                        {palabrasActualesResumen} / {resumenMinPalabras} palabras{" "}
                        {resumenCumpleMinimo ? "✓" : `(faltan ${palabrasFaltantes})`}
                      </span>
                    </div>

                    <div className="border-2 border-amber-200 rounded-2xl p-4 space-y-3 bg-amber-50/35">
                      <label className="block text-base font-bold text-slate-900 leading-snug">
                        Redacta con tus propias palabras un resumen completo del texto (mínimo{" "}
                        {resumenMinPalabras} palabras):
                      </label>

                      <textarea
                        rows={5}
                        onPaste={bloquearPegado}
                        onDrop={bloquearPegado}
                        placeholder={`Escribe aquí tu resumen con tus propias palabras (debes alcanzar al menos ${resumenMinPalabras} palabras, pegar deshabilitado)...`}
                        value={respResumen}
                        onChange={(e) => setRespResumen(e.target.value)}
                        className="w-full bg-white border border-amber-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                      />

                      {!resumenCumpleMinimo && (
                        <p className="text-xs sm:text-sm font-bold text-amber-950">
                          ⚠️ Requisito obligatorio: escribe al menos {palabrasFaltantes}{" "}
                          {palabrasFaltantes === 1 ? "palabra más" : "palabras más"} para habilitar la corrección.
                        </p>
                      )}

                      {evaluacion?.correccion_resumen &&
                        renderBloqueFeedbackEstructurado(
                          evaluacion.correccion_resumen,
                          "Comprensión (síntesis de ideas principales):",
                          "Expresión escrita (ortografía, puntuación y cohesión):"
                        )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Pie de la Ventana con botones */}
        <div className="bg-slate-100 border-t border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={corrigiendo}
            onClick={() => {
              setRespLiterales(preguntasLiterales.map(() => ""));
              setRespInferenciales(preguntasInferenciales.map(() => ""));
              setRespResumen("");
              setEvaluacion(null);
              setPasoActual(0);
              setIntentosPorPaso({});
            }}
            className="px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-slate-950 cursor-pointer"
          >
            Limpiar respuestas
          </button>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onCerrar}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-bold text-slate-800 cursor-pointer"
            >
              Volver a la lectura
            </button>
            <button
              type="button"
              disabled={deshabilitarBotonEnviar}
              onClick={manejarCorreccion}
              title={
                !modoSecuencial && !resumenCumpleMinimo
                  ? `Completa el resumen (faltan ${palabrasFaltantes} palabras)`
                  : undefined
              }
              className="px-6 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-400 disabled:cursor-not-allowed text-white text-sm sm:text-base font-extrabold shadow-sm transition cursor-pointer"
            >
              {corrigiendo
                ? "Analizando..."
                : modoSecuencial
                ? intentosAgotados
                  ? "🔒 Correcciones agotadas (5/5)"
                  : `🧭 Comprobar (${intentosPasoActivo}/${MAX_INTENTOS_POR_PREGUNTA})`
                : !resumenCumpleMinimo
                ? `🔒 Faltan ${palabrasFaltantes} pal. en el resumen`
                : "🧭 Probar entrenador IA"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}