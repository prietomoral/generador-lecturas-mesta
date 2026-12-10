"use client";

import { useState, useRef, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "../lib/supabase";

const MAX_INTENTOS = 10;
const MAX_INTENTOS_POR_PREGUNTA = 5;
const MAX_ALIAS_CHARS = 6;

const NIVELES_ESCALA = [
  "No conseguido",
  "Bajamente Conseguido",
  "Conseguido",
  "Altamente Conseguido",
];

function esNivelDominado(nivel?: string): boolean {
  return nivel === "Conseguido" || nivel === "Altamente Conseguido";
}

function esNivelAprobadoParaAvanzar(nivel?: string): boolean {
  return (
    nivel === "Bajamente Conseguido" ||
    nivel === "Conseguido" ||
    nivel === "Altamente Conseguido"
  );
}

function calcularMediaNiveles(nivelComp: string, nivelExpr: string): string {
  const idxComp = Math.max(0, NIVELES_ESCALA.indexOf(nivelComp));
  const idxExpr = Math.max(0, NIVELES_ESCALA.indexOf(nivelExpr));
  const mediaIdx = Math.floor((idxComp + idxExpr) / 2);
  return NIVELES_ESCALA[mediaIdx] || "No conseguido";
}

function formatearDuracion(segundosTotales: number): string {
  const segs = Math.max(1, Math.round(segundosTotales));
  const min = Math.floor(segs / 60);
  const rem = segs % 60;
  if (min === 0) return `${rem} s`;
  return `${min} min ${rem.toString().padStart(2, "0")} s`;
}

interface DesglosePuntuacion {
  total: number; // 0 a 100
  notaSobre10: string; // ej. "9,2"
  puntosBase: number;
  puntosIntentos: number;
  puntosTiempo: number;
  tiempoSegundos: number;
  comprobacionesTotales: number;
}

function calcularPuntuacionFinal({
  mediaGlobal,
  intentosGlobales,
  comprobacionesPaso,
  totalPasos,
  tiempoSegundos,
}: {
  mediaGlobal: string;
  intentosGlobales: number;
  comprobacionesPaso: number;
  totalPasos: number;
  tiempoSegundos: number;
}): DesglosePuntuacion {
  let puntosBase = 10;
  if (mediaGlobal === "Altamente Conseguido") puntosBase = 70;
  else if (mediaGlobal === "Conseguido") puntosBase = 60;
  else if (mediaGlobal === "Bajamente Conseguido") puntosBase = 35;

  const entregasExtra = Math.max(0, intentosGlobales - 1);
  const revisionesExtra = Math.max(0, comprobacionesPaso - Math.max(1, totalPasos));
  const penalizacionIntentos = entregasExtra * 4 + revisionesExtra * 2;
  const puntosIntentos = Math.max(0, 15 - penalizacionIntentos);

  const minutos = tiempoSegundos / 60;
  const minutosExtra = Math.max(0, Math.floor(minutos - 5));
  const puntosTiempo = Math.max(0, 15 - minutosExtra);

  const total = Math.min(100, Math.max(0, puntosBase + puntosIntentos + puntosTiempo));
  const notaSobre10 = (total / 10).toFixed(1).replace(".", ",");

  return {
    total,
    notaSobre10,
    puntosBase,
    puntosIntentos,
    puntosTiempo,
    tiempoSegundos: Math.max(1, Math.round(tiempoSegundos)),
    comprobacionesTotales: comprobacionesPaso + intentosGlobales,
  };
}

function calcularNivelGlobalActividad(
  totalLiterales: number,
  totalInferenciales: number,
  tieneResumen: boolean,
  corrLit: CorreccionItem[],
  corrInf: CorreccionItem[],
  corrRes?: CorreccionItem | null
): { compGlobal: string; exprGlobal: string; mediaGlobal: string } {
  const items: (CorreccionItem | undefined | null)[] = [];

  for (let i = 0; i < totalLiterales; i++) items.push(corrLit[i]);
  for (let i = 0; i < totalInferenciales; i++) items.push(corrInf[i]);
  if (tieneResumen) items.push(corrRes);

  if (items.length === 0) {
    return {
      compGlobal: "No conseguido",
      exprGlobal: "No conseguido",
      mediaGlobal: "No conseguido",
    };
  }

  let sumaComp = 0;
  let sumaExpr = 0;

  for (const item of items) {
    const idxC = item ? Math.max(0, NIVELES_ESCALA.indexOf(item.nivel_comprension)) : 0;
    const idxE = item ? Math.max(0, NIVELES_ESCALA.indexOf(item.nivel_expresion)) : 0;
    sumaComp += idxC;
    sumaExpr += idxE;
  }

  const avgCompIdx = Math.floor(sumaComp / items.length);
  const avgExprIdx = Math.floor(sumaExpr / items.length);

  const compGlobal = NIVELES_ESCALA[avgCompIdx] || "No conseguido";
  const exprGlobal = NIVELES_ESCALA[avgExprIdx] || "No conseguido";
  const mediaGlobal = calcularMediaNiveles(compGlobal, exprGlobal);

  return { compGlobal, exprGlobal, mediaGlobal };
}

interface Pregunta {
  pregunta: string;
  respuesta: string;
}

interface Actividad {
  codigo: string;
  titulo: string;
  texto: string;
  edad: string;
  pdf_url?: string | null;
  media_url?: string | null;
  media_tipo?: "youtube" | "video" | "audio" | null;
  preguntas_literales: Pregunta[];
  preguntas_inferenciales: Pregunta[];
  resumen_min_palabras?: number | null;
  resumen_modelo?: string | null;
  bloqueo_secuencial?: boolean | null;
}

interface CorreccionItem {
  nivel_comprension: string;
  nivel_expresion: string;
  nivel_media?: string;
  estado: string;
  pista_comprension: string;
  consejo_redaccion: string;
}

interface ResultadoCorreccion {
  nivel_global: string;
  nivel_comprension_global: string;
  nivel_expresion_global: string;
  comentario_general: string;
  comentario_alumno?: string;
  correcciones_literales: CorreccionItem[];
  correcciones_inferenciales: CorreccionItem[];
  correccion_resumen?: CorreccionItem | null;
  progreso_pasos?: {
    dominados: number;
    total: number;
    paso_actual_etiqueta: string;
  };
  metricas_alumno?: {
    tiempo_segundos: number;
    comprobaciones_paso: number;
    intentos_por_paso?: Record<string, number>;
    completado_en?: string;
    puntuacion?: DesglosePuntuacion;
  };
}

type PasoSecuencial =
  | { tipo: "literal"; indice: number; pregunta: Pregunta; etiqueta: string; clave: string }
  | { tipo: "inferencial"; indice: number; pregunta: Pregunta; etiqueta: string; clave: string }
  | { tipo: "resumen"; etiqueta: string; clave: string };

function contarPalabras(texto: string): number {
  const limpio = (texto || "").trim();
  if (!limpio) return 0;
  return limpio.split(/\s+/).filter(Boolean).length;
}

async function fetchConReintento429(url: string, options: RequestInit, maxReintentos = 3) {
  for (let intento = 0; intento <= maxReintentos; intento++) {
    const res = await fetch(url, options);
    if (res.status !== 429 || intento === maxReintentos) {
      return res;
    }
    const baseMs = (intento + 1) * 2000;
    const jitterMs = Math.floor(Math.random() * 2500);
    await new Promise((resolve) => setTimeout(resolve, baseMs + jitterMs));
  }
  return fetch(url, options);
}

function VistaAlumnoContenido() {
  const searchParams = useSearchParams();
  const [codigo, setCodigo] = useState(searchParams.get("codigo") || "");
  const [nombreAlumno, setNombreAlumno] = useState("");
  const [actividad, setActividad] = useState<Actividad | null>(null);
  const [respLiterales, setRespLiterales] = useState<string[]>([]);
  const [respInferenciales, setRespInferenciales] = useState<string[]>([]);
  const [respResumen, setRespResumen] = useState("");
  const [evaluacion, setEvaluacion] = useState<ResultadoCorreccion | null>(null);
  const [intentos, setIntentos] = useState(0);
  const [comprobacionesPaso, setComprobacionesPaso] = useState(0);
  const [intentosPorPaso, setIntentosPorPaso] = useState<Record<string, number>>({});
  const [tiempoBaseSegundos, setTiempoBaseSegundos] = useState(0);
  const [segundosSesion, setSegundosSesion] = useState(0);
  const [superada, setSuperada] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [corrigiendoPaso, setCorrigiendoPaso] = useState(false);
  const [enviandoGlobal, setEnviandoGlobal] = useState(false);
  const [vistaLectura, setVistaLectura] = useState<"original" | "texto">("original");
  const [avisoPegado, setAvisoPegado] = useState<string | null>(null);

  const [comentarioAlumno, setComentarioAlumno] = useState("");
  const [guardandoComentario, setGuardandoComentario] = useState(false);
  const [comentarioGuardadoOk, setComentarioGuardadoOk] = useState(false);

  const [modoSecuencial, setModoSecuencial] = useState(true);
  const [pasoActual, setPasoActual] = useState(0);
  const bannerSuperadaRef = useRef<HTMLDivElement | null>(null);

  const estadoTiempoRef = useRef({
    actividadCodigo: "",
    nombreAlumno: "",
    tiempoTotal: 0,
    comprobacionesPaso: 0,
    intentosPorPaso: {} as Record<string, number>,
    superada: false,
    evaluacion: null as ResultadoCorreccion | null,
  });

  const bloqueoSecuencial = actividad?.bloqueo_secuencial ?? true;
  const sinIntentos = intentos >= MAX_INTENTOS && !superada;
  const bloqueado = superada || sinIntentos;
  const ocupado = corrigiendoPaso || enviandoGlobal;

  useEffect(() => {
    estadoTiempoRef.current = {
      actividadCodigo: actividad?.codigo || "",
      nombreAlumno: nombreAlumno.trim().slice(0, MAX_ALIAS_CHARS),
      tiempoTotal: tiempoBaseSegundos + segundosSesion,
      comprobacionesPaso,
      intentosPorPaso,
      superada,
      evaluacion,
    };
  }, [
    actividad,
    nombreAlumno,
    tiempoBaseSegundos,
    segundosSesion,
    comprobacionesPaso,
    intentosPorPaso,
    superada,
    evaluacion,
  ]);

  useEffect(() => {
    if (!actividad || bloqueado || ocupado) return;
    const intervalo = setInterval(() => {
      setSegundosSesion((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(intervalo);
  }, [actividad, bloqueado, ocupado]);

  useEffect(() => {
    if (!actividad || bloqueado) return;

    const guardarTiempoEnProgreso = async () => {
      const snap = estadoTiempoRef.current;
      if (!snap.actividadCodigo || !snap.nombreAlumno || snap.superada || snap.tiempoTotal <= 0) {
        return;
      }

      const evalConTiempo: ResultadoCorreccion = snap.evaluacion
        ? {
            ...snap.evaluacion,
            metricas_alumno: {
              ...snap.evaluacion.metricas_alumno,
              tiempo_segundos: snap.tiempoTotal,
              comprobaciones_paso: snap.comprobacionesPaso,
              intentos_por_paso: snap.intentosPorPaso,
            },
          }
        : {
            nivel_global: "No conseguido",
            nivel_comprension_global: "No conseguido",
            nivel_expresion_global: "No conseguido",
            comentario_general: "",
            correcciones_literales: [],
            correcciones_inferenciales: [],
            correccion_resumen: null,
            metricas_alumno: {
              tiempo_segundos: snap.tiempoTotal,
              comprobaciones_paso: snap.comprobacionesPaso,
              intentos_por_paso: snap.intentosPorPaso,
            },
          };

      await supabase.from("entregas").upsert(
        {
          actividad_codigo: snap.actividadCodigo,
          nombre_alumno: snap.nombreAlumno,
          ultima_evaluacion: evalConTiempo,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "actividad_codigo,nombre_alumno" }
      );
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        void guardarTiempoEnProgreso();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [actividad, bloqueado]);

  const tiempoEnVivoSegundos = superada
    ? evaluacion?.metricas_alumno?.puntuacion?.tiempoSegundos ??
      evaluacion?.metricas_alumno?.tiempo_segundos ??
      tiempoBaseSegundos
    : tiempoBaseSegundos + segundosSesion;

  useEffect(() => {
    if (superada && bannerSuperadaRef.current) {
      bannerSuperadaRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      bannerSuperadaRef.current.focus({ preventScroll: true });
    }
  }, [superada]);

  const minPalabrasResumen = Number(actividad?.resumen_min_palabras) || 0;
  const requiereResumen = minPalabrasResumen > 0;
  const palabrasActualesResumen = contarPalabras(respResumen);
  const resumenCumpleMinimo =
    !requiereResumen || palabrasActualesResumen >= minPalabrasResumen;
  const palabrasFaltantes = Math.max(0, minPalabrasResumen - palabrasActualesResumen);

  const pasosSecuenciales: PasoSecuencial[] = actividad
    ? [
        ...(actividad.preguntas_literales || []).map((p, i) => ({
          tipo: "literal" as const,
          indice: i,
          pregunta: p,
          clave: `lit-${i}`,
          etiqueta: `Literal L${i + 1}`,
        })),
        ...(actividad.preguntas_inferenciales || []).map((p, i) => ({
          tipo: "inferencial" as const,
          indice: i,
          pregunta: p,
          clave: `inf-${i}`,
          etiqueta: `Inferencial I${i + 1}`,
        })),
        ...(requiereResumen
          ? [{ tipo: "resumen" as const, clave: "resumen", etiqueta: "Resumen final" }]
          : []),
      ]
    : [];

  const obtenerCorreccionPaso = (
    evalData: ResultadoCorreccion | null,
    paso?: PasoSecuencial
  ): CorreccionItem | null => {
    if (!paso || !evalData) return null;
    if (paso.tipo === "literal") {
      return evalData.correcciones_literales?.[paso.indice] || null;
    }
    if (paso.tipo === "inferencial") {
      return evalData.correcciones_inferenciales?.[paso.indice] || null;
    }
    return evalData.correccion_resumen || null;
  };

  const estaPasoSuperadoParaAvanzar = (
    evalData: ResultadoCorreccion | null,
    paso?: PasoSecuencial,
    mapaIntentos: Record<string, number> = intentosPorPaso
  ): boolean => {
    if (!paso) return false;
    const intentosEnPaso = mapaIntentos[paso.clave] || 0;
    if (intentosEnPaso >= MAX_INTENTOS_POR_PREGUNTA) return true;

    const corr = obtenerCorreccionPaso(evalData, paso);
    if (!corr) return false;
    const media =
      corr.nivel_media ||
      calcularMediaNiveles(corr.nivel_comprension, corr.nivel_expresion);
    return esNivelAprobadoParaAvanzar(media);
  };

  const estaPasoPleno = (
    evalData: ResultadoCorreccion | null,
    paso?: PasoSecuencial
  ): boolean => {
    const corr = obtenerCorreccionPaso(evalData, paso);
    return Boolean(
      corr &&
        esNivelDominado(corr.nivel_comprension) &&
        esNivelDominado(corr.nivel_expresion)
    );
  };

  const maxPasoDesbloqueado = (() => {
    if (!bloqueoSecuencial) {
      return Math.max(0, pasosSecuenciales.length - 1);
    }
    for (let i = 0; i < pasosSecuenciales.length; i++) {
      if (!estaPasoSuperadoParaAvanzar(evaluacion, pasosSecuenciales[i])) {
        return i;
      }
    }
    return Math.max(0, pasosSecuenciales.length - 1);
  })();

  const todosLosPasosCompletados =
    pasosSecuenciales.length > 0 &&
    pasosSecuenciales.every((p) => estaPasoSuperadoParaAvanzar(evaluacion, p));

  const todasLasRespuestasRellenas =
    (actividad?.preguntas_literales || []).every((_, i) =>
      Boolean(respLiterales[i]?.trim())
    ) &&
    (actividad?.preguntas_inferenciales || []).every((_, i) =>
      Boolean(respInferenciales[i]?.trim())
    ) &&
    (!requiereResumen || resumenCumpleMinimo);

  const listoParaEntregar = bloqueoSecuencial
    ? todosLosPasosCompletados
    : todasLasRespuestasRellenas;

  const indicePasoSeguro = Math.min(
    pasoActual,
    maxPasoDesbloqueado,
    Math.max(0, pasosSecuenciales.length - 1)
  );
  const pasoActivo = pasosSecuenciales[indicePasoSeguro];
  const corrPasoActivo = obtenerCorreccionPaso(evaluacion, pasoActivo);
  const intentosPasoActivo = pasoActivo ? intentosPorPaso[pasoActivo.clave] || 0 : 0;
  const intentosPasoActivoAgotados = intentosPasoActivo >= MAX_INTENTOS_POR_PREGUNTA;
  const pasoActivoPleno = estaPasoPleno(evaluacion, pasoActivo);
  const pasoActivoSuperado = estaPasoSuperadoParaAvanzar(evaluacion, pasoActivo);
  const esUltimoPaso = indicePasoSeguro >= pasosSecuenciales.length - 1;

  const totalLit = (actividad?.preguntas_literales || []).length;
  const totalInf = (actividad?.preguntas_inferenciales || []).length;
  const indiceGlobalLiteral = (idx: number) => idx;
  const indiceGlobalInferencial = (idx: number) => totalLit + idx;
  const indiceGlobalResumen = totalLit + totalInf;
  const resumenDesbloqueado =
    !bloqueoSecuencial || indiceGlobalResumen <= maxPasoDesbloqueado;

  const parrafosTexto = (actividad?.texto || "")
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

  const entrarActividad = async (e: React.FormEvent) => {
    e.preventDefault();
    const codLimpio = codigo.trim().toUpperCase();
    const nomLimpio = nombreAlumno.replace(/\s+/g, "").trim().slice(0, MAX_ALIAS_CHARS);
    if (!codLimpio || !nomLimpio) return;
    setNombreAlumno(nomLimpio);

    setCargando(true);
    try {
      const { data: act, error } = await supabase
        .from("actividades")
        .select("*")
        .eq("codigo", codLimpio)
        .single();

      if (error || !act) {
        alert("No existe ninguna actividad con ese código.");
        return;
      }

      const actTipada = act as Actividad;
      const esBloqueoActivo = actTipada.bloqueo_secuencial ?? true;
      setActividad(actTipada);
      setModoSecuencial(esBloqueoActivo);
      setSegundosSesion(0);

      const { data: entregaPrevia } = await supabase
        .from("entregas")
        .select("*")
        .eq("actividad_codigo", codLimpio)
        .eq("nombre_alumno", nomLimpio)
        .maybeSingle();

      if (entregaPrevia) {
        const litGuardadas =
          entregaPrevia.respuestas_literales?.length > 0
            ? entregaPrevia.respuestas_literales
            : (act.preguntas_literales || []).map(() => "");
        const infGuardadas =
          entregaPrevia.respuestas_inferenciales?.length > 0
            ? entregaPrevia.respuestas_inferenciales
            : (act.preguntas_inferenciales || []).map(() => "");

        setRespLiterales(litGuardadas);
        setRespInferenciales(infGuardadas);
        setRespResumen(entregaPrevia.respuesta_resumen || "");
        const evalPrevia: ResultadoCorreccion | null =
          entregaPrevia.ultima_evaluacion || null;
        setEvaluacion(evalPrevia);
        setComentarioAlumno(evalPrevia?.comentario_alumno || "");
        setIntentos(entregaPrevia.intentos || 0);
        setComprobacionesPaso(evalPrevia?.metricas_alumno?.comprobaciones_paso || 0);
        const mapaIntentosPrevios = evalPrevia?.metricas_alumno?.intentos_por_paso || {};
        setIntentosPorPaso(mapaIntentosPrevios);

        const tiempoGuardado =
          evalPrevia?.metricas_alumno?.puntuacion?.tiempoSegundos ??
          evalPrevia?.metricas_alumno?.tiempo_segundos ??
          0;
        setTiempoBaseSegundos(tiempoGuardado);
        setSuperada(Boolean(entregaPrevia.superada));

        if (evalPrevia && esBloqueoActivo) {
          const litLen = (actTipada.preguntas_literales || []).length;
          const infLen = (actTipada.preguntas_inferenciales || []).length;
          let primerPendiente = 0;
          let encontrado = false;

          for (let i = 0; i < litLen; i++) {
            const c = evalPrevia.correcciones_literales?.[i];
            const media = c
              ? c.nivel_media || calcularMediaNiveles(c.nivel_comprension, c.nivel_expresion)
              : "No conseguido";
            const agotado = (mapaIntentosPrevios[`lit-${i}`] || 0) >= MAX_INTENTOS_POR_PREGUNTA;
            if (!agotado && !esNivelAprobadoParaAvanzar(media)) {
              primerPendiente = i;
              encontrado = true;
              break;
            }
          }
          if (!encontrado) {
            for (let j = 0; j < infLen; j++) {
              const c = evalPrevia.correcciones_inferenciales?.[j];
              const media = c
                ? c.nivel_media || calcularMediaNiveles(c.nivel_comprension, c.nivel_expresion)
                : "No conseguido";
              const agotado = (mapaIntentosPrevios[`inf-${j}`] || 0) >= MAX_INTENTOS_POR_PREGUNTA;
              if (!agotado && !esNivelAprobadoParaAvanzar(media)) {
                primerPendiente = litLen + j;
                encontrado = true;
                break;
              }
            }
          }
          if (!encontrado && (Number(actTipada.resumen_min_palabras) || 0) > 0) {
            primerPendiente = litLen + infLen;
          }
          setPasoActual(primerPendiente);
        } else {
          setPasoActual(0);
        }
      } else {
        const litVacias = (act.preguntas_literales || []).map(() => "");
        const infVacias = (act.preguntas_inferenciales || []).map(() => "");
        setRespLiterales(litVacias);
        setRespInferenciales(infVacias);
        setRespResumen("");
        setComentarioAlumno("");
        setComprobacionesPaso(0);
        setIntentosPorPaso({});
        setTiempoBaseSegundos(0);
        setPasoActual(0);

        await supabase.from("entregas").upsert(
          {
            actividad_codigo: codLimpio,
            nombre_alumno: nomLimpio,
            intentos: 0,
            nivel_logro: "No conseguido",
            nivel_comprension: "No conseguido",
            nivel_expresion: "No conseguido",
            superada: false,
            respuestas_literales: litVacias,
            respuestas_inferenciales: infVacias,
            respuesta_resumen: null,
            ultima_evaluacion: {
              nivel_global: "No conseguido",
              nivel_comprension_global: "No conseguido",
              nivel_expresion_global: "No conseguido",
              comentario_general: "",
              correcciones_literales: [],
              correcciones_inferenciales: [],
              correccion_resumen: null,
              metricas_alumno: {
                tiempo_segundos: 0,
                comprobaciones_paso: 0,
                intentos_por_paso: {},
              },
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: "actividad_codigo,nombre_alumno" }
        );
      }
    } finally {
      setCargando(false);
    }
  };

  // 1) Comprobar un paso individual (máximo 5 intentos por pregunta)
  const comprobarPasoIndividual = async (pasoForzado?: PasoSecuencial) => {
    if (!actividad || bloqueado || ocupado) return;

    const pasoObjetivo =
      pasoForzado ||
      (modoSecuencial ? pasoActivo : pasosSecuenciales[maxPasoDesbloqueado]);

    if (!pasoObjetivo) return;

    const intentosActualesEnPaso = intentosPorPaso[pasoObjetivo.clave] || 0;
    if (intentosActualesEnPaso >= MAX_INTENTOS_POR_PREGUNTA) {
      alert(`Ya has agotado los ${MAX_INTENTOS_POR_PREGUNTA} intentos para esta pregunta.`);
      return;
    }

    if (pasoObjetivo.tipo === "literal" && !respLiterales[pasoObjetivo.indice]?.trim()) {
      alert(
        `Debes responder primero a la pregunta L${pasoObjetivo.indice + 1} antes de comprobarla.`
      );
      return;
    }
    if (
      pasoObjetivo.tipo === "inferencial" &&
      !respInferenciales[pasoObjetivo.indice]?.trim()
    ) {
      alert(
        `Debes responder primero a la pregunta I${pasoObjetivo.indice + 1} antes de comprobarla.`
      );
      return;
    }
    if (pasoObjetivo.tipo === "resumen" && !resumenCumpleMinimo) {
      alert(
        `El resumen es obligatorio y debe tener al menos ${minPalabrasResumen} palabras (llevas ${palabrasActualesResumen}).`
      );
      return;
    }

    setCorrigiendoPaso(true);
    const nuevasComprobaciones = comprobacionesPaso + 1;
    const siguienteIntentoEnPaso = intentosActualesEnPaso + 1;
    const nuevoMapaIntentos = {
      ...intentosPorPaso,
      [pasoObjetivo.clave]: siguienteIntentoEnPaso,
    };
    const tiempoActualSeg = tiempoBaseSegundos + segundosSesion;

    try {
      const payload = {
        titulo: actividad.titulo,
        texto: actividad.texto,
        edad: actividad.edad,
        intentoActual: siguienteIntentoEnPaso,
        preguntas_literales:
          pasoObjetivo.tipo === "literal" ? [pasoObjetivo.pregunta] : [],
        preguntas_inferenciales:
          pasoObjetivo.tipo === "inferencial" ? [pasoObjetivo.pregunta] : [],
        respuestasAlumnoLiterales:
          pasoObjetivo.tipo === "literal" ? [respLiterales[pasoObjetivo.indice] || ""] : [],
        respuestasAlumnoInferenciales:
          pasoObjetivo.tipo === "inferencial"
            ? [respInferenciales[pasoObjetivo.indice] || ""]
            : [],
        resumenMinPalabras: pasoObjetivo.tipo === "resumen" ? minPalabrasResumen : 0,
        resumenModelo: pasoObjetivo.tipo === "resumen" ? actividad.resumen_modelo || "" : "",
        respuestaAlumnoResumen: pasoObjetivo.tipo === "resumen" ? respResumen : undefined,
      };

      const res = await fetchConReintento429("/api/corregir-lectura", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data: ResultadoCorreccion & { error?: string } = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Error al evaluar el paso");

      const base: ResultadoCorreccion = evaluacion || {
        nivel_global: "No conseguido",
        nivel_comprension_global: "No conseguido",
        nivel_expresion_global: "No conseguido",
        comentario_general: data.comentario_general,
        correcciones_literales: [],
        correcciones_inferenciales: [],
        correccion_resumen: null,
      };

      const nuevasLit = [...(base.correcciones_literales || [])];
      const nuevasInf = [...(base.correcciones_inferenciales || [])];
      let nuevoRes = base.correccion_resumen || null;

      if (pasoObjetivo.tipo === "literal" && data.correcciones_literales?.[0]) {
        nuevasLit[pasoObjetivo.indice] = data.correcciones_literales[0];
      } else if (
        pasoObjetivo.tipo === "inferencial" &&
        data.correcciones_inferenciales?.[0]
      ) {
        nuevasInf[pasoObjetivo.indice] = data.correcciones_inferenciales[0];
      } else if (pasoObjetivo.tipo === "resumen" && data.correccion_resumen) {
        nuevoRes = data.correccion_resumen;
      }

      const { compGlobal, exprGlobal, mediaGlobal } = calcularNivelGlobalActividad(
        totalLit,
        totalInf,
        requiereResumen,
        nuevasLit,
        nuevasInf,
        nuevoRes
      );

      const evalTemp: ResultadoCorreccion = {
        ...base,
        correcciones_literales: nuevasLit,
        correcciones_inferenciales: nuevasInf,
        correccion_resumen: nuevoRes,
      };

      let pasosCompletados = 0;
      pasosSecuenciales.forEach((p) => {
        if (estaPasoSuperadoParaAvanzar(evalTemp, p, nuevoMapaIntentos)) {
          pasosCompletados++;
        }
      });

      const totalPasos = pasosSecuenciales.length;
      const siguientePasoIdx = Math.min(pasosCompletados, Math.max(0, totalPasos - 1));
      const etiquetaPasoActual = !bloqueoSecuencial
        ? "Modo avance libre"
        : pasosCompletados >= totalPasos
        ? "Listo para entregar"
        : pasosSecuenciales[siguientePasoIdx]?.etiqueta || "En curso";

      const evaluacionActualizada: ResultadoCorreccion = {
        ...base,
        nivel_global: mediaGlobal,
        nivel_comprension_global: compGlobal,
        nivel_expresion_global: exprGlobal,
        comentario_alumno: comentarioAlumno.trim() || base.comentario_alumno,
        correcciones_literales: nuevasLit,
        correcciones_inferenciales: nuevasInf,
        correccion_resumen: nuevoRes,
        progreso_pasos: {
          dominados: pasosCompletados,
          total: totalPasos,
          paso_actual_etiqueta: etiquetaPasoActual,
        },
        metricas_alumno: {
          tiempo_segundos: tiempoActualSeg,
          comprobaciones_paso: nuevasComprobaciones,
          intentos_por_paso: nuevoMapaIntentos,
        },
      };

      await supabase.from("entregas").upsert(
        {
          actividad_codigo: actividad.codigo,
          nombre_alumno: nombreAlumno.trim().slice(0, MAX_ALIAS_CHARS),
          intentos,
          nivel_logro: mediaGlobal,
          nivel_comprension: compGlobal,
          nivel_expresion: exprGlobal,
          superada: false,
          respuestas_literales: respLiterales,
          respuestas_inferenciales: respInferenciales,
          respuesta_resumen: requiereResumen ? respResumen : null,
          ultima_evaluacion: evaluacionActualizada,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "actividad_codigo,nombre_alumno" }
      );

      setComprobacionesPaso(nuevasComprobaciones);
      setIntentosPorPaso(nuevoMapaIntentos);
      setEvaluacion(evaluacionActualizada);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error inesperado.";
      alert("Error: " + msg);
    } finally {
      setCorrigiendoPaso(false);
    }
  };

  // 2) Entregar actividad completa al profesor
  const entregarActividadCompleta = async () => {
    if (!actividad || bloqueado || ocupado) return;

    if (bloqueoSecuencial && !todosLosPasosCompletados) {
      alert(
        "Debes completar todos los pasos (alcanzando al menos Bajamente Conseguido o agotando los 5 intentos) antes de realizar la entrega final."
      );
      return;
    }

    if (!bloqueoSecuencial && !todasLasRespuestasRellenas) {
      alert("Responde a todas las preguntas (y al resumen si lo hay) antes de entregar.");
      return;
    }

    if (requiereResumen && !resumenCumpleMinimo) {
      alert(
        `El resumen es obligatorio y debe tener al menos ${minPalabrasResumen} palabras.`
      );
      return;
    }

    setEnviandoGlobal(true);
    const nuevoIntento = intentos + 1;
    const tiempoFinalSeg = Math.max(1, tiempoBaseSegundos + segundosSesion);

    try {
      let data: ResultadoCorreccion & { error?: string };

      const tieneTodasLasCorreccionesPrevias =
        bloqueoSecuencial &&
        evaluacion &&
        (actividad.preguntas_literales || []).every((_, i) =>
          Boolean(evaluacion.correcciones_literales?.[i])
        ) &&
        (actividad.preguntas_inferenciales || []).every((_, i) =>
          Boolean(evaluacion.correcciones_inferenciales?.[i])
        ) &&
        (!requiereResumen || Boolean(evaluacion.correccion_resumen));

      if (tieneTodasLasCorreccionesPrevias && evaluacion) {
        data = {
          ...evaluacion,
          comentario_general:
            evaluacion.comentario_general ||
            "Actividad completada paso a paso y entregada correctamente al profesor.",
        };
      } else {
        const res = await fetchConReintento429("/api/corregir-lectura", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            titulo: actividad.titulo,
            texto: actividad.texto,
            edad: actividad.edad,
            intentoActual: nuevoIntento,
            preguntas_literales: actividad.preguntas_literales,
            preguntas_inferenciales: actividad.preguntas_inferenciales,
            respuestasAlumnoLiterales: respLiterales,
            respuestasAlumnoInferenciales: respInferenciales,
            resumenMinPalabras: minPalabrasResumen,
            resumenModelo: actividad.resumen_modelo || "",
            respuestaAlumnoResumen: requiereResumen ? respResumen : undefined,
          }),
        });

        data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "Error al evaluar entrega");
      }

      const compGlobal = data.nivel_comprension_global || data.nivel_global;
      const exprGlobal = data.nivel_expresion_global || data.nivel_global;
      const mediaGlobal = calcularMediaNiveles(compGlobal, exprGlobal);

      const estaSuperada = bloqueoSecuencial
        ? todosLosPasosCompletados
        : esNivelAprobadoParaAvanzar(mediaGlobal);

      const totalPasos = pasosSecuenciales.length;

      let completadosFinal = 0;
      (actividad.preguntas_literales || []).forEach((_, i) => {
        const c = data.correcciones_literales?.[i];
        const m = c
          ? c.nivel_media || calcularMediaNiveles(c.nivel_comprension, c.nivel_expresion)
          : "No conseguido";
        if (esNivelAprobadoParaAvanzar(m)) completadosFinal++;
      });
      (actividad.preguntas_inferenciales || []).forEach((_, i) => {
        const c = data.correcciones_inferenciales?.[i];
        const m = c
          ? c.nivel_media || calcularMediaNiveles(c.nivel_comprension, c.nivel_expresion)
          : "No conseguido";
        if (esNivelAprobadoParaAvanzar(m)) completadosFinal++;
      });
      if (requiereResumen && data.correccion_resumen) {
        const m =
          data.correccion_resumen.nivel_media ||
          calcularMediaNiveles(
            data.correccion_resumen.nivel_comprension,
            data.correccion_resumen.nivel_expresion
          );
        if (esNivelAprobadoParaAvanzar(m)) completadosFinal++;
      }

      const puntuacionCalculada = calcularPuntuacionFinal({
        mediaGlobal,
        intentosGlobales: nuevoIntento,
        comprobacionesPaso,
        totalPasos,
        tiempoSegundos: tiempoFinalSeg,
      });

      const evaluacionFinal: ResultadoCorreccion = {
        ...data,
        nivel_global: mediaGlobal,
        nivel_comprension_global: compGlobal,
        nivel_expresion_global: exprGlobal,
        comentario_alumno: comentarioAlumno.trim() || undefined,
        progreso_pasos: {
          dominados: bloqueoSecuencial ? totalPasos : completadosFinal,
          total: totalPasos,
          paso_actual_etiqueta: estaSuperada ? "Completada" : "Revisión final",
        },
        metricas_alumno: {
          tiempo_segundos: tiempoFinalSeg,
          comprobaciones_paso: comprobacionesPaso,
          intentos_por_paso: intentosPorPaso,
          completado_en: estaSuperada ? new Date().toISOString() : undefined,
          puntuacion: puntuacionCalculada,
        },
      };

      const { error: errorUpsert } = await supabase.from("entregas").upsert(
        {
          actividad_codigo: actividad.codigo,
          nombre_alumno: nombreAlumno.trim().slice(0, MAX_ALIAS_CHARS),
          intentos: nuevoIntento,
          nivel_logro: mediaGlobal,
          nivel_comprension: compGlobal,
          nivel_expresion: exprGlobal,
          superada: estaSuperada,
          respuestas_literales: respLiterales,
          respuestas_inferenciales: respInferenciales,
          respuesta_resumen: requiereResumen ? respResumen : null,
          ultima_evaluacion: evaluacionFinal,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "actividad_codigo,nombre_alumno" }
      );

      if (errorUpsert) {
        console.error("Error guardando entrega final en Supabase:", errorUpsert.message);
      }

      setTiempoBaseSegundos(tiempoFinalSeg);
      setSegundosSesion(0);
      setIntentos(nuevoIntento);
      setEvaluacion(evaluacionFinal);
      setSuperada(estaSuperada);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error inesperado.";
      alert("Error: " + msg);
    } finally {
      setEnviandoGlobal(false);
    }
  };

  // 3) Guardar o actualizar comentario/incidencia del alumno después de entregar
  const guardarIncidenciaAlumno = async () => {
    if (!actividad || !evaluacion) return;
    setGuardandoComentario(true);
    setComentarioGuardadoOk(false);
    try {
      const evalActualizada: ResultadoCorreccion = {
        ...evaluacion,
        comentario_alumno: comentarioAlumno.trim() || undefined,
      };
      const { error } = await supabase
        .from("entregas")
        .update({
          ultima_evaluacion: evalActualizada,
          updated_at: new Date().toISOString(),
        })
        .eq("actividad_codigo", actividad.codigo)
        .eq("nombre_alumno", nombreAlumno.trim().slice(0, MAX_ALIAS_CHARS));

      if (error) throw error;
      setEvaluacion(evalActualizada);
      setComentarioGuardadoOk(true);
      setTimeout(() => setComentarioGuardadoOk(false), 4000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "No se pudo guardar el comentario.";
      alert("Error: " + msg);
    } finally {
      setGuardandoComentario(false);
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

  if (!actividad) {
    return (
      <div className="min-h-screen bg-[#f1f5f9] flex items-center justify-center p-4 sm:p-6">
        <div className="bg-white max-w-md w-full rounded-3xl shadow-xl shadow-slate-300/50 border border-slate-200/90 overflow-hidden">
          <div className="bg-gradient-to-r from-indigo-950 via-blue-900 to-indigo-900 px-7 py-6 text-white">
            <span className="inline-block text-xs font-bold uppercase tracking-wider bg-white/15 border border-white/25 px-3 py-1 rounded-full mb-2">
              DialectIA · IESO Sierra la Mesta
            </span>
            <p className="text-xs text-indigo-100/90 leading-relaxed">
              Entrenador de Competencia Lingüística — Programa NEXO (Educalectura-Educalem)
            </p>
          </div>

          <form onSubmit={entrarActividad} className="p-7 space-y-5">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
              Acceder a la actividad de clase
            </h1>
            <div>
              <label className="block text-sm font-bold text-slate-800 mb-1.5">
                Código de la actividad
              </label>
              <input
                type="text"
                required
                placeholder="Ej: MESTA-482"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.toUpperCase())}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-base text-slate-900 uppercase font-mono font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-sm font-bold text-slate-800">
                  Tu alias (máx. {MAX_ALIAS_CHARS} caracteres)
                </label>
                <span className="text-xs font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                  {nombreAlumno.length}/{MAX_ALIAS_CHARS}
                </span>
              </div>
              <input
                type="text"
                required
                maxLength={MAX_ALIAS_CHARS}
                placeholder="Ej: Leo24"
                value={nombreAlumno}
                onChange={(e) =>
                  setNombreAlumno(
                    e.target.value.replace(/\s+/g, "").slice(0, MAX_ALIAS_CHARS)
                  )
                }
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-base font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
              />
              <div className="mt-3 space-y-2">
                <p className="text-xs font-medium text-amber-950 bg-amber-50 border border-amber-300 rounded-xl px-3.5 py-2.5 leading-relaxed">
                  🛡️ <strong>Usa solo un alias corto (máximo {MAX_ALIAS_CHARS} caracteres, sin espacios):</strong> Por protección de datos, no escribas tu nombre real ni tus apellidos. Inventa un código o apodo breve (ej. <em>Alex08</em>, <em>Luna24</em>) y apúntalo por si tienes que volver a entrar.
                </p>
                <p className="text-xs font-medium text-indigo-950 bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
                  🧭 <strong>Esto es un entrenamiento, no un examen:</strong> Los consejos y el nivel de logro que te muestre la IA sirven únicamente para ayudarte a mejorar tu comprensión lectora y no cuentan para tu nota.
                </p>
              </div>
            </div>
            <button
              type="submit"
              disabled={cargando}
              className="w-full bg-indigo-700 hover:bg-indigo-600 text-white text-base font-extrabold py-3.5 rounded-xl shadow-md shadow-indigo-700/20 transition cursor-pointer"
            >
              {cargando ? "Cargando actividad..." : "Entrar y comenzar"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const mediaGlobalActual = evaluacion
    ? calcularMediaNiveles(
        evaluacion.nivel_comprension_global || evaluacion.nivel_global,
        evaluacion.nivel_expresion_global || evaluacion.nivel_global
      )
    : "";

  const puntuacionFinal =
    evaluacion?.metricas_alumno?.puntuacion ||
    (intentos > 0
      ? calcularPuntuacionFinal({
          mediaGlobal: mediaGlobalActual || "Conseguido",
          intentosGlobales: intentos,
          comprobacionesPaso,
          totalPasos: pasosSecuenciales.length,
          tiempoSegundos: tiempoEnVivoSegundos,
        })
      : null);

  const pasoAEnviar = modoSecuencial
    ? pasoActivo
    : pasosSecuenciales[maxPasoDesbloqueado];
  const intentosPasoAEnviar = pasoAEnviar ? intentosPorPaso[pasoAEnviar.clave] || 0 : 0;
  const intentosPasoAEnviarAgotados = intentosPasoAEnviar >= MAX_INTENTOS_POR_PREGUNTA;

  const deshabilitarComprobarPaso =
    ocupado ||
    intentosPasoAEnviarAgotados ||
    (pasoAEnviar?.tipo === "resumen" && !resumenCumpleMinimo);

  return (
    <div className="min-h-screen bg-[#f1f5f9] p-4 sm:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="bg-white border border-slate-200/90 rounded-3xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 shadow-sm">
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-700 mb-1">
              DialectIA · IESO Sierra la Mesta · Programa NEXO (Educalectura-Educalem)
            </div>
            <div className="text-xs sm:text-sm text-slate-600 mb-1">
              Alias: <strong className="font-mono text-slate-900">{nombreAlumno}</strong> · Código:{" "}
              <span className="font-mono font-extrabold text-indigo-950">{actividad.codigo}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 leading-snug">
              {actividad.titulo}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {bloqueoSecuencial ? (
              <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setPasoActual(maxPasoDesbloqueado);
                    setModoSecuencial(true);
                  }}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    modoSecuencial
                      ? "bg-indigo-700 text-white shadow-xs"
                      : "text-slate-700 hover:text-slate-950"
                  }`}
                >
                  🎯 Paso a paso
                </button>
                <button
                  type="button"
                  onClick={() => setModoSecuencial(false)}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    !modoSecuencial
                      ? "bg-indigo-700 text-white shadow-xs"
                      : "text-slate-700 hover:text-slate-950"
                  }`}
                >
                  📋 Todas las preguntas
                </button>
              </div>
            ) : (
              <span className="text-xs font-extrabold px-3.5 py-1.5 rounded-full bg-slate-100 text-slate-800 border border-slate-300">
                🔓 Modo avance libre
              </span>
            )}

            <span
              title="Tiempo invertido en la actividad (pausado durante la corrección)"
              className={`text-xs font-mono font-extrabold px-3.5 py-1.5 rounded-full border ${
                ocupado
                  ? "bg-amber-50 text-amber-900 border-amber-300"
                  : "bg-indigo-50 text-indigo-950 border-indigo-200"
              }`}
            >
              {ocupado ? "⏸️" : "⏱️"} {formatearDuracion(tiempoEnVivoSegundos)}
            </span>

            <span
              title="Los intentos se contabilizan únicamente al realizar la entrega global"
              className="text-xs font-extrabold px-3.5 py-1.5 rounded-full bg-slate-100 text-slate-800 border border-slate-200"
            >
              Entregas globales: {intentos} / {MAX_INTENTOS}
            </span>
            {superada && (
              <span className="text-xs font-extrabold px-3.5 py-1.5 rounded-full bg-emerald-600 text-white border border-emerald-700 shadow-xs">
                ✅ SUPERADA · {puntuacionFinal ? `${puntuacionFinal.total} pts` : mediaGlobalActual}
              </span>
            )}
            {sinIntentos && (
              <span className="text-xs font-extrabold px-3.5 py-1.5 rounded-full bg-rose-100 text-rose-950 border border-rose-300">
                ⛔ Límite de 10 entregas alcanzado
              </span>
            )}
          </div>
        </div>

        {/* RECUADRO REMARCADO DE CONFIRMACIÓN DE ENTREGA, SUPERACIÓN Y PUNTUACIÓN FINAL */}
        {superada && (
          <div
            ref={bannerSuperadaRef}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className="bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border-4 border-emerald-500 rounded-3xl p-6 sm:p-8 shadow-xl shadow-emerald-900/10 space-y-5 outline-none focus:ring-4 focus:ring-emerald-400/50"
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b-2 border-emerald-200 pb-5">
              <div className="flex items-start sm:items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-3xl font-black shrink-0 shadow-md">
                  ✓
                </div>
                <div>
                  <span className="inline-block text-xs font-black uppercase tracking-widest bg-emerald-600 text-white px-3 py-1 rounded-full mb-1.5">
                    Estado: Entregada y Superada
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black text-emerald-950 tracking-tight">
                    ¡Actividad completada con éxito!
                  </h2>
                  <p className="text-sm font-semibold text-emerald-900 mt-0.5">
                    Alias: <span className="font-mono font-extrabold">{nombreAlumno}</span> · Código:{" "}
                    <span className="font-mono font-extrabold">{actividad.codigo}</span> · Nivel:{" "}
                    <strong>{mediaGlobalActual || "Conseguido"}</strong>
                  </p>
                </div>
              </div>

              {puntuacionFinal && (
                <div className="bg-white border-2 border-emerald-500 rounded-2xl px-6 py-3.5 text-center shrink-0 shadow-sm">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                    Puntuación Final
                  </div>
                  <div className="text-3xl sm:text-4xl font-black text-emerald-950 leading-none my-1">
                    {puntuacionFinal.total} <span className="text-base font-extrabold text-emerald-700">/ 100</span>
                  </div>
                  <div className="text-xs font-extrabold text-teal-800">
                    Nota equivalente: {puntuacionFinal.notaSobre10} / 10
                  </div>
                </div>
              )}
            </div>

            {puntuacionFinal && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs sm:text-sm">
                <div className="bg-white border border-emerald-200 rounded-2xl p-3.5 flex items-center justify-between">
                  <div>
                    <div className="font-extrabold text-slate-900">🎯 Nivel de logro</div>
                    <div className="text-xs text-slate-600">{mediaGlobalActual}</div>
                  </div>
                  <span className="font-mono font-black text-base text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl">
                    +{puntuacionFinal.puntosBase} pts
                  </span>
                </div>

                <div className="bg-white border border-emerald-200 rounded-2xl p-3.5 flex items-center justify-between">
                  <div>
                    <div className="font-extrabold text-slate-900">
                      {puntuacionFinal.puntosIntentos === 15
                        ? "⚡ ¡A la primera!"
                        : "🔄 Intentos usados"}
                    </div>
                    <div className="text-xs text-slate-600">
                      {intentos} {intentos === 1 ? "entrega" : "entregas"} · {comprobacionesPaso}{" "}
                      {comprobacionesPaso === 1 ? "revisión" : "revisiones"} (máx. 15 pts)
                    </div>
                  </div>
                  <span className="font-mono font-black text-base text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-xl">
                    +{puntuacionFinal.puntosIntentos} pts
                  </span>
                </div>

                <div className="bg-white border border-emerald-200 rounded-2xl p-3.5 flex items-center justify-between">
                  <div>
                    <div className="font-extrabold text-slate-900">⏱️ Tiempo total</div>
                    <div className="text-xs text-slate-600">
                      {formatearDuracion(puntuacionFinal.tiempoSegundos)}
                    </div>
                  </div>
                  <span className="font-mono font-black text-base text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-xl">
                    +{puntuacionFinal.puntosTiempo} pts
                  </span>
                </div>
              </div>
            )}

            {evaluacion && (
              <div className="space-y-4">
                <p className="text-sm sm:text-base leading-relaxed text-emerald-950 bg-white/80 border border-emerald-200 rounded-2xl p-4 font-medium">
                  {evaluacion.comentario_general}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs sm:text-sm font-extrabold">
                  <div className="bg-white border-2 border-blue-200 rounded-2xl px-4 py-3 flex items-center justify-between text-blue-950">
                    <span>1. Comprensión:</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-blue-100 border border-blue-300">
                      {evaluacion.nivel_comprension_global}
                    </span>
                  </div>
                  <div className="bg-white border-2 border-indigo-200 rounded-2xl px-4 py-3 flex items-center justify-between text-indigo-950">
                    <span>2. Expresión:</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 border border-indigo-300">
                      {evaluacion.nivel_expresion_global}
                    </span>
                  </div>
                  <div className="bg-white border-2 border-emerald-300 rounded-2xl px-4 py-3 flex items-center justify-between text-emerald-950">
                    <span>Media General:</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 border border-emerald-400">
                      {mediaGlobalActual}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Cuadro post-entrega para reportar incidencias o fallos de corrección al profesor */}
            <div className="bg-white border-2 border-emerald-300 rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs sm:text-sm font-extrabold text-slate-900">
                  💬 Observaciones o incidencias para el profesor (revisión de corrección IA):
                </label>
                {comentarioGuardadoOk && (
                  <span className="text-xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 rounded-full">
                    ✓ Comentario guardado para tu profesor
                  </span>
                )}
              </div>
              <textarea
                rows={2}
                maxLength={500}
                placeholder="Si crees que la IA ha corregido mal alguna respuesta o has tenido algún problema, explícalo aquí para que tu profesor lo revise..."
                value={comentarioAlumno}
                onChange={(e) => setComentarioAlumno(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  {comentarioAlumno.length}/500 caracteres
                </span>
                <button
                  type="button"
                  disabled={guardandoComentario}
                  onClick={guardarIncidenciaAlumno}
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-400 text-white text-xs font-extrabold transition cursor-pointer"
                >
                  {guardandoComentario ? "Guardando..." : "📩 Enviar observación al profesor"}
                </button>
              </div>
            </div>

            <div className="bg-emerald-900 text-white rounded-2xl px-4 py-3 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
              <span>
                🔒 Tu entrega, tu tiempo y tu puntuación ya están registrados. Puedes revisar tus respuestas abajo o cerrar esta ventana.
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-3xl p-6 h-fit shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                {actividad.media_url ? "Recurso audiovisual" : "Documento de lectura"}
              </h2>
              {!actividad.media_url && actividad.pdf_url && (
                <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setVistaLectura("original")}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      vistaLectura === "original"
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "text-slate-700 hover:text-slate-950"
                    }`}
                  >
                    📑 Documento original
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
                    📝 Solo texto
                  </button>
                </div>
              )}
            </div>

            {actividad.media_url ? (
              <div className="space-y-3">
                {actividad.media_tipo === "youtube" && (
                  <div className="w-full aspect-video rounded-2xl overflow-hidden border border-slate-300 bg-black shadow-inner">
                    <iframe
                      src={actividad.media_url}
                      title={actividad.titulo}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="w-full h-full"
                    />
                  </div>
                )}
                {actividad.media_tipo === "video" && (
                  <video
                    controls
                    src={actividad.media_url}
                    className="w-full rounded-2xl border border-slate-300 bg-black"
                  />
                )}
                {actividad.media_tipo === "audio" && (
                  <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4">
                    <audio controls src={actividad.media_url} className="w-full" />
                  </div>
                )}
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Escucha atentamente el audio o vídeo tantas veces como necesites antes de responder.
                </p>
              </div>
            ) : actividad.pdf_url && vistaLectura === "original" ? (
              <div className="w-full h-[540px] rounded-2xl overflow-hidden border border-slate-300 bg-slate-200 shadow-inner">
                <iframe
                  src={`${actividad.pdf_url}#toolbar=1&navpanes=0`}
                  title={actividad.titulo}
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

          <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-3xl p-6 space-y-6 shadow-sm">
            {avisoPegado && (
              <div className="bg-rose-50 border-2 border-rose-300 text-rose-950 rounded-2xl px-4 py-3 text-xs sm:text-sm font-bold shadow-xs">
                {avisoPegado}
              </div>
            )}

            {evaluacion && !superada && !bloqueoSecuencial && intentos > 0 && (
              <div className="border-2 rounded-2xl p-5 space-y-3 border-amber-300 bg-amber-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-extrabold text-base sm:text-lg text-amber-950">
                    📊 Resultado de tu entrega global (Intento {intentos} de {MAX_INTENTOS})
                  </div>
                  {puntuacionFinal && (
                    <span className="font-mono font-extrabold text-xs px-3 py-1 rounded-full bg-white border border-amber-400 text-amber-950">
                      Puntuación provisional: {puntuacionFinal.total} / 100 pts
                    </span>
                  )}
                </div>
                <p className="text-sm sm:text-base leading-relaxed text-slate-800">
                  {evaluacion.comentario_general}
                </p>
                <div className="flex flex-wrap gap-2.5 pt-1 text-xs font-extrabold">
                  <span className="px-3.5 py-1 rounded-full bg-white border border-blue-300 text-blue-950">
                    1. Comprensión: {evaluacion.nivel_comprension_global}
                  </span>
                  <span className="px-3.5 py-1 rounded-full bg-white border border-indigo-300 text-indigo-950">
                    2. Expresión: {evaluacion.nivel_expresion_global}
                  </span>
                  <span className="px-3.5 py-1 rounded-full bg-white border border-slate-300 text-slate-900">
                    Media General: {mediaGlobalActual}
                  </span>
                </div>
              </div>
            )}

            {bloqueoSecuencial && modoSecuencial && pasoActivo ? (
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
                          intentosPasoActivoAgotados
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
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Alcanza al menos <strong>Bajamente Conseguido</strong> para desbloquear la siguiente pregunta (máximo <strong>{MAX_INTENTOS_POR_PREGUNTA} intentos</strong> por pregunta). Al terminar todas, pulsa <strong>Entregar actividad completa</strong>.
                  </p>
                </div>

                {pasoActivo.tipo === "literal" && (
                  <div className="border-2 border-blue-200 rounded-2xl p-5 space-y-3.5 bg-blue-50/25">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-blue-900 bg-blue-100 inline-block px-3 py-1 rounded-xl">
                      Comprensión Literal · Pregunta {pasoActivo.indice + 1} de {totalLit}
                    </span>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                      L{pasoActivo.indice + 1}. {pasoActivo.pregunta.pregunta}
                    </label>
                    <textarea
                      rows={3}
                      disabled={bloqueado || intentosPasoActivoAgotados}
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder="Redacta una oración completa con tus propias palabras (pegar deshabilitado)..."
                      value={respLiterales[pasoActivo.indice] || ""}
                      onChange={(e) => {
                        const copia = [...respLiterales];
                        copia[pasoActivo.indice] = e.target.value;
                        setRespLiterales(copia);
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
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
                      Comprensión Inferencial · Pregunta {pasoActivo.indice + 1} de {totalInf}
                    </span>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                      I{pasoActivo.indice + 1}. {pasoActivo.pregunta.pregunta}
                    </label>
                    <textarea
                      rows={3}
                      disabled={bloqueado || intentosPasoActivoAgotados}
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder="Redacta tu respuesta razonada con tus propias palabras (pegar deshabilitado)..."
                      value={respInferenciales[pasoActivo.indice] || ""}
                      onChange={(e) => {
                        const copia = [...respInferenciales];
                        copia[pasoActivo.indice] = e.target.value;
                        setRespInferenciales(copia);
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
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
                        Actividad Final · Redacción de Resumen
                      </span>
                      <span
                        className={`text-xs font-extrabold px-3 py-1 rounded-full border ${
                          resumenCumpleMinimo
                            ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                            : "bg-amber-100 text-amber-950 border-amber-300"
                        }`}
                      >
                        {palabrasActualesResumen} / {minPalabrasResumen} palabras{" "}
                        {resumenCumpleMinimo ? "✓" : `(faltan ${palabrasFaltantes})`}
                      </span>
                    </div>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                      Redacta con tus propias palabras un resumen completo del texto (mínimo{" "}
                      {minPalabrasResumen} palabras):
                    </label>
                    <textarea
                      rows={5}
                      disabled={bloqueado || intentosPasoActivoAgotados}
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder={`Escribe aquí tu resumen con tus propias palabras (mínimo ${minPalabrasResumen} palabras, pegar deshabilitado)...`}
                      value={respResumen}
                      onChange={(e) => setRespResumen(e.target.value)}
                      className="w-full bg-white border border-amber-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                    />
                    {!bloqueado && !resumenCumpleMinimo && (
                      <p className="text-xs sm:text-sm font-bold text-amber-950">
                        ⚠️ Requisito obligatorio: escribe al menos {palabrasFaltantes}{" "}
                        {palabrasFaltantes === 1 ? "palabra más" : "palabras más"} para habilitar la comprobación.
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

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    disabled={indicePasoSeguro === 0}
                    onClick={() => setPasoActual((p) => Math.max(0, p - 1))}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs sm:text-sm font-bold text-slate-800 cursor-pointer"
                  >
                    ⬅️ Pregunta anterior
                  </button>

                  {pasoActivoSuperado ? (
                    esUltimoPaso ? (
                      superada ? (
                        <div className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-extrabold shadow-xs">
                          🏆 Actividad entregada ({puntuacionFinal?.total ?? 0} pts)
                        </div>
                      ) : (
                        <div className="px-4 py-2.5 rounded-xl bg-emerald-100 border border-emerald-400 text-emerald-950 text-xs sm:text-sm font-extrabold">
                          ✅ Todos los pasos completados · Pulsa abajo para entregar
                        </div>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setPasoActual((p) => Math.min(maxPasoDesbloqueado, p + 1))
                        }
                        className="px-5 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-600 text-white text-xs sm:text-sm font-extrabold shadow-sm transition cursor-pointer"
                      >
                        {pasoActivoPleno
                          ? "✅ Dominado · Siguiente pregunta ➡️"
                          : intentosPasoActivoAgotados
                          ? "⏭️ Intentos agotados · Siguiente pregunta ➡️"
                          : "👍 Superado · Siguiente pregunta ➡️"}
                      </button>
                    )
                  ) : (
                    <span className="text-xs sm:text-sm font-semibold text-slate-600">
                      🔒 Alcanza al menos <strong>Bajamente Conseguido</strong> para avanzar (quedan{" "}
                      <strong>{MAX_INTENTOS_POR_PREGUNTA - intentosPasoActivo}</strong>{" "}
                      {MAX_INTENTOS_POR_PREGUNTA - intentosPasoActivo === 1 ? "intento" : "intentos"})
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <>
                {bloqueoSecuencial ? (
                  <div className="bg-indigo-50/80 border border-indigo-200 rounded-2xl px-4 py-3 text-xs sm:text-sm text-indigo-950 flex items-center justify-between gap-2">
                    <span>
                      🔒 <strong>Progreso secuencial activo:</strong> alcanza al menos <em>Bajamente Conseguido</em> (o agota los 5 intentos) para desbloquear la siguiente.
                    </span>
                    <span className="font-extrabold whitespace-nowrap">
                      Paso {maxPasoDesbloqueado + 1} / {pasosSecuenciales.length}
                    </span>
                  </div>
                ) : (
                  <div className="bg-slate-100 border border-slate-200 rounded-2xl px-4 py-3 text-xs sm:text-sm text-slate-800">
                    🔓 <strong>Avance libre:</strong> puedes responder en el orden que prefieras, pedir revisión individual de cada pregunta (máx. {MAX_INTENTOS_POR_PREGUNTA} intentos) y entregar al terminar.
                  </div>
                )}

                {(actividad.preguntas_literales || []).map((item, idx) => {
                  const corr = evaluacion?.correcciones_literales?.[idx];
                  const idxGlobal = indiceGlobalLiteral(idx);
                  const pasoLit = pasosSecuenciales[idxGlobal];
                  const desbloqueada = !bloqueoSecuencial || idxGlobal <= maxPasoDesbloqueado;
                  const intentosLit = intentosPorPaso[`lit-${idx}`] || 0;
                  const agotadoLit = intentosLit >= MAX_INTENTOS_POR_PREGUNTA;
                  const superadaLit = estaPasoSuperadoParaAvanzar(evaluacion, pasoLit);

                  return (
                    <div
                      key={`L-${idx}`}
                      className={`border rounded-2xl p-4 sm:p-5 space-y-3 transition ${
                        desbloqueada
                          ? "border-slate-200 bg-slate-50/40"
                          : "border-slate-200 bg-slate-100/80 opacity-75"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-base font-bold text-slate-900 leading-snug">
                          L{idx + 1}. {item.pregunta}
                        </label>
                        {superadaLit ? (
                          <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-950 border border-emerald-300 shrink-0">
                            {agotadoLit && !estaPasoPleno(evaluacion, pasoLit)
                              ? `⏭️ ${intentosLit}/${MAX_INTENTOS_POR_PREGUNTA} intentos`
                              : "✅ Superada"}
                          </span>
                        ) : !desbloqueada ? (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 shrink-0">
                            🔒 Bloqueada
                          </span>
                        ) : !bloqueoSecuencial && !bloqueado && !agotadoLit ? (
                          <button
                            type="button"
                            disabled={ocupado || !respLiterales[idx]?.trim()}
                            onClick={() => comprobarPasoIndividual(pasoLit)}
                            className="text-xs font-bold px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            🔍 Comprobar L{idx + 1} ({intentosLit}/{MAX_INTENTOS_POR_PREGUNTA})
                          </button>
                        ) : (
                          <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-950 shrink-0">
                            ✍️ Activa ({intentosLit}/{MAX_INTENTOS_POR_PREGUNTA})
                          </span>
                        )}
                      </div>

                      <textarea
                        rows={2}
                        disabled={bloqueado || !desbloqueada || agotadoLit}
                        onPaste={bloquearPegado}
                        onDrop={bloquearPegado}
                        placeholder={
                          desbloqueada
                            ? "Redacta una oración completa (pegar deshabilitado)..."
                            : "🔒 Supera la pregunta anterior para desbloquear esta casilla."
                        }
                        value={respLiterales[idx] || ""}
                        onChange={(e) => {
                          const copia = [...respLiterales];
                          copia[idx] = e.target.value;
                          setRespLiterales(copia);
                        }}
                        className="w-full bg-white border border-slate-300 rounded-xl p-3 text-base leading-relaxed text-slate-900 disabled:bg-slate-200/70 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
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

                {(actividad.preguntas_inferenciales || []).map((item, idx) => {
                  const corr = evaluacion?.correcciones_inferenciales?.[idx];
                  const idxGlobal = indiceGlobalInferencial(idx);
                  const pasoInf = pasosSecuenciales[idxGlobal];
                  const desbloqueada = !bloqueoSecuencial || idxGlobal <= maxPasoDesbloqueado;
                  const intentosInf = intentosPorPaso[`inf-${idx}`] || 0;
                  const agotadoInf = intentosInf >= MAX_INTENTOS_POR_PREGUNTA;
                  const superadaInf = estaPasoSuperadoParaAvanzar(evaluacion, pasoInf);

                  return (
                    <div
                      key={`I-${idx}`}
                      className={`border rounded-2xl p-4 sm:p-5 space-y-3 transition ${
                        desbloqueada
                          ? "border-slate-200 bg-slate-50/40"
                          : "border-slate-200 bg-slate-100/80 opacity-75"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-base font-bold text-slate-900 leading-snug">
                          I{idx + 1}. {item.pregunta}
                        </label>
                        {superadaInf ? (
                          <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-950 border border-emerald-300 shrink-0">
                            {agotadoInf && !estaPasoPleno(evaluacion, pasoInf)
                              ? `⏭️ ${intentosInf}/${MAX_INTENTOS_POR_PREGUNTA} intentos`
                              : "✅ Superada"}
                          </span>
                        ) : !desbloqueada ? (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 shrink-0">
                            🔒 Bloqueada
                          </span>
                        ) : !bloqueoSecuencial && !bloqueado && !agotadoInf ? (
                          <button
                            type="button"
                            disabled={ocupado || !respInferenciales[idx]?.trim()}
                            onClick={() => comprobarPasoIndividual(pasoInf)}
                            className="text-xs font-bold px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            🔍 Comprobar I{idx + 1} ({intentosInf}/{MAX_INTENTOS_POR_PREGUNTA})
                          </button>
                        ) : (
                          <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-950 shrink-0">
                            ✍️ Activa ({intentosInf}/{MAX_INTENTOS_POR_PREGUNTA})
                          </span>
                        )}
                      </div>

                      <textarea
                        rows={2}
                        disabled={bloqueado || !desbloqueada || agotadoInf}
                        onPaste={bloquearPegado}
                        onDrop={bloquearPegado}
                        placeholder={
                          desbloqueada
                            ? "Redacta tu respuesta razonada (pegar deshabilitado)..."
                            : "🔒 Supera la pregunta anterior para desbloquear esta casilla."
                        }
                        value={respInferenciales[idx] || ""}
                        onChange={(e) => {
                          const copia = [...respInferenciales];
                          copia[idx] = e.target.value;
                          setRespInferenciales(copia);
                        }}
                        className="w-full bg-white border border-slate-300 rounded-xl p-3 text-base leading-relaxed text-slate-900 disabled:bg-slate-200/70 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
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

                {requiereResumen && (
                  <div
                    className={`border-2 rounded-2xl p-4 sm:p-5 space-y-3 transition ${
                      resumenDesbloqueado
                        ? "border-amber-200 bg-amber-50/35"
                        : "border-slate-200 bg-slate-100/80 opacity-75"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-amber-950 bg-amber-100 px-3 py-1 rounded-xl">
                        Actividad Final · Redacción de Resumen (Obligatorio)
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-extrabold px-3 py-1 rounded-full border ${
                            !resumenDesbloqueado
                              ? "bg-slate-200 text-slate-700 border-slate-300"
                              : resumenCumpleMinimo
                              ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                              : "bg-amber-100 text-amber-950 border-amber-300"
                          }`}
                        >
                          {!resumenDesbloqueado
                            ? "🔒 Bloqueado hasta completar las preguntas"
                            : `${palabrasActualesResumen} / ${minPalabrasResumen} palabras ${
                                resumenCumpleMinimo ? "✓" : `(faltan ${palabrasFaltantes})`
                              }`}
                        </span>
                        {!bloqueoSecuencial &&
                          !bloqueado &&
                          (intentosPorPaso["resumen"] || 0) < MAX_INTENTOS_POR_PREGUNTA && (
                            <button
                              type="button"
                              disabled={ocupado || !resumenCumpleMinimo}
                              onClick={() =>
                                comprobarPasoIndividual(pasosSecuenciales[indiceGlobalResumen])
                              }
                              className="text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 disabled:opacity-40 cursor-pointer shrink-0"
                            >
                              🔍 Comprobar resumen ({intentosPorPaso["resumen"] || 0}/
                              {MAX_INTENTOS_POR_PREGUNTA})
                            </button>
                          )}
                      </div>
                    </div>

                    <label className="block text-base font-bold text-slate-900 leading-snug">
                      Redacta con tus propias palabras un resumen completo del texto (mínimo{" "}
                      {minPalabrasResumen} palabras):
                    </label>

                    <textarea
                      rows={5}
                      disabled={
                        bloqueado ||
                        !resumenDesbloqueado ||
                        (intentosPorPaso["resumen"] || 0) >= MAX_INTENTOS_POR_PREGUNTA
                      }
                      onPaste={bloquearPegado}
                      onDrop={bloquearPegado}
                      placeholder={
                        resumenDesbloqueado
                          ? `Escribe aquí tu resumen con tus propias palabras (mínimo ${minPalabrasResumen} palabras, pegar deshabilitado)...`
                          : "🔒 Completa todas las preguntas anteriores para desbloquear el resumen final."
                      }
                      value={respResumen}
                      onChange={(e) => setRespResumen(e.target.value)}
                      className="w-full bg-white border border-amber-300 rounded-xl p-3.5 text-base leading-relaxed text-slate-900 disabled:bg-slate-200/70 disabled:border-slate-300 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                    />

                    {!bloqueado && resumenDesbloqueado && !resumenCumpleMinimo && (
                      <p className="text-xs sm:text-sm font-bold text-amber-950">
                        ⚠️ Requisito obligatorio: escribe al menos {palabrasFaltantes}{" "}
                        {palabrasFaltantes === 1 ? "palabra más" : "palabras más"} para habilitar la comprobación.
                      </p>
                    )}

                    {evaluacion?.correccion_resumen &&
                      renderBloqueFeedbackEstructurado(
                        evaluacion.correccion_resumen,
                        "Comprensión (síntesis de ideas principales):",
                        "Expresión escrita (ortografía, puntuación y cohesión):"
                      )}
                  </div>
                )}
              </>
            )}

            {/* Cuadro opcional de incidencias/comentarios antes de entregar */}
            {!bloqueado && (
              <div className="bg-slate-50 border border-slate-300 rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs sm:text-sm font-extrabold text-slate-800">
                    💬 ¿Alguna incidencia o comentario para el profesor? (Opcional)
                  </label>
                  <span className="text-[11px] font-mono text-slate-500">
                    {comentarioAlumno.length}/500
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Si crees que la IA no ha valorado bien alguna respuesta o has tenido algún problema, indícalo aquí para que lo revise tu profesor.
                </p>
                <textarea
                  rows={2}
                  maxLength={500}
                  placeholder="Ej.: En la pregunta I2 mi respuesta dice lo mismo que el texto pero la IA me la marcó como No conseguido..."
                  value={comentarioAlumno}
                  onChange={(e) => setComentarioAlumno(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl p-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                />
              </div>
            )}

            {/* Botonera inferior */}
            {!bloqueado && (
              <div className="space-y-3 pt-2">
                {bloqueoSecuencial ? (
                  !todosLosPasosCompletados ? (
                    <button
                      type="button"
                      disabled={deshabilitarComprobarPaso}
                      onClick={() => comprobarPasoIndividual()}
                      className="w-full py-3.5 rounded-xl bg-indigo-700 hover:bg-indigo-600 disabled:bg-slate-400 disabled:cursor-not-allowed text-white font-extrabold text-sm sm:text-base shadow-sm transition cursor-pointer"
                    >
                      {corrigiendoPaso
                        ? "Analizando esta respuesta..."
                        : intentosPasoAEnviarAgotados
                        ? `🔒 Intentos agotados en este paso (${MAX_INTENTOS_POR_PREGUNTA}/${MAX_INTENTOS_POR_PREGUNTA})`
                        : pasoAEnviar?.tipo === "resumen" && !resumenCumpleMinimo
                        ? `🔒 Completa el resumen (faltan ${palabrasFaltantes} palabras)`
                        : `🔍 Comprobar paso ${
                            (modoSecuencial ? indicePasoSeguro : maxPasoDesbloqueado) + 1
                          } de ${pasosSecuenciales.length} (intento ${
                            intentosPasoAEnviar + 1
                          }/${MAX_INTENTOS_POR_PREGUNTA})`}
                    </button>
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-3">
                      {!intentosPasoAEnviarAgotados && (
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => comprobarPasoIndividual()}
                          className="sm:w-1/3 py-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 font-bold text-xs sm:text-sm transition cursor-pointer"
                        >
                          {corrigiendoPaso
                            ? "Revisando..."
                            : `🔍 Mejorar paso (${intentosPasoAEnviar}/${MAX_INTENTOS_POR_PREGUNTA})`}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={entregarActividadCompleta}
                        className={`${
                          intentosPasoAEnviarAgotados ? "w-full" : "sm:w-2/3"
                        } py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-400 text-white font-extrabold text-sm sm:text-base shadow-sm transition cursor-pointer`}
                      >
                        {enviandoGlobal
                          ? "Enviando entrega global al profesor..."
                          : `📤 Entregar actividad completa al profesor (Intento ${
                              intentos + 1
                            } de ${MAX_INTENTOS})`}
                      </button>
                    </div>
                  )
                ) : (
                  <button
                    type="button"
                    disabled={ocupado || !listoParaEntregar}
                    onClick={entregarActividadCompleta}
                    className="w-full py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-400 disabled:cursor-not-allowed text-white font-extrabold text-sm sm:text-base shadow-sm transition cursor-pointer"
                  >
                    {enviandoGlobal
                      ? "Enviando entrega global al profesor..."
                      : !listoParaEntregar
                      ? "✍️ Responde a todas las preguntas para habilitar la entrega"
                      : `📤 Entregar actividad completa al profesor (Intento ${
                          intentos + 1
                        } de ${MAX_INTENTOS})`}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PaginaAlumno() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-700 font-semibold">Cargando entrenador...</div>}>
      <VistaAlumnoContenido />
    </Suspense>
  );
}