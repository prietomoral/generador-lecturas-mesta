"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { supabase } from "../lib/supabase";

const NIVELES_ESCALA = [
  "No conseguido",
  "Bajamente Conseguido",
  "Conseguido",
  "Altamente Conseguido",
];

const PUNTOS_POR_NIVEL: Record<string, number> = {
  "Altamente Conseguido": 10,
  "Conseguido": 7.5,
  "Bajamente Conseguido": 5,
  "No conseguido": 2.5,
};

function calcularMediaNiveles(nivelComp: string, nivelExpr: string): string {
  const idxComp = Math.max(0, NIVELES_ESCALA.indexOf(nivelComp));
  const idxExpr = Math.max(0, NIVELES_ESCALA.indexOf(nivelExpr));
  const mediaIdx = Math.floor((idxComp + idxExpr) / 2);
  return NIVELES_ESCALA[mediaIdx] || "No conseguido";
}

interface ProgresoPasos {
  dominados: number;
  total: number;
  paso_actual_etiqueta: string;
}

interface EntregaAlumno {
  id: string;
  nombre_alumno: string;
  intentos: number;
  puntuacion?: number | null;
  nivel_logro: string;
  nivel_comprension?: string | null;
  nivel_expresion?: string | null;
  superada: boolean;
  ultima_evaluacion?: {
    puntuacion?: number | { total?: number };
    comentario_alumno?: string;
    progreso_pasos?: ProgresoPasos;
    metricas_alumno?: {
      puntuacion?: { total?: number };
    };
  } | null;
  updated_at: string;
}

interface PanelSeguimientoClaseProps {
  codigoActividad: string;
  tituloActividad: string;
  bloqueoSecuencial?: boolean;
}

function obtenerPuntuacionAlumno(e: EntregaAlumno): number {
  if (typeof e.puntuacion === "number" && !Number.isNaN(e.puntuacion)) {
    return Number(e.puntuacion.toFixed(1));
  }
  const puntEval = e.ultima_evaluacion?.puntuacion;
  if (typeof puntEval === "number" && !Number.isNaN(puntEval)) {
    return Number(puntEval.toFixed(1));
  }
  const puntMetricas = e.ultima_evaluacion?.metricas_alumno?.puntuacion?.total;
  if (typeof puntMetricas === "number" && !Number.isNaN(puntMetricas)) {
    return Number((puntMetricas / 10).toFixed(1));
  }

  const nivelComp = e.nivel_comprension || e.nivel_logro;
  const nivelExpr = e.nivel_expresion || e.nivel_logro;
  const ptsComp = PUNTOS_POR_NIVEL[nivelComp] ?? 0;
  const ptsExpr = PUNTOS_POR_NIVEL[nivelExpr] ?? 0;
  const base = (ptsComp + ptsExpr) / 2;

  const progreso = e.ultima_evaluacion?.progreso_pasos;
  if (progreso && progreso.total > 0 && !e.superada) {
    const ratio = progreso.dominados / progreso.total;
    return Number((base * ratio).toFixed(1));
  }

  return Number(base.toFixed(1));
}

export default function PanelSeguimientoClase({
  codigoActividad,
  tituloActividad,
  bloqueoSecuencial = false,
}: PanelSeguimientoClaseProps) {
  const [entregas, setEntregas] = useState<EntregaAlumno[]>([]);
  const [cargando, setCargando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [alumnoIncidenciaAbierta, setAlumnoIncidenciaAbierta] = useState<string | null>(null);

  const enlaceAlumno =
    typeof window !== "undefined"
      ? `${window.location.origin}/alumno?codigo=${codigoActividad}`
      : `/alumno?codigo=${codigoActividad}`;

  const cargarEntregas = useCallback(async () => {
    if (!codigoActividad) return;
    setCargando(true);
    try {
      const { data, error } = await supabase
        .from("entregas")
        .select("*")
        .eq("actividad_codigo", codigoActividad);

      if (!error && data) {
        setEntregas(data as EntregaAlumno[]);
      }
    } finally {
      setCargando(false);
    }
  }, [codigoActividad]);

  useEffect(() => {
    if (!codigoActividad) return;

    let activo = true;

    const inicializar = async () => {
      const { data, error } = await supabase
        .from("entregas")
        .select("*")
        .eq("actividad_codigo", codigoActividad);

      if (activo && !error && data) {
        setEntregas(data as EntregaAlumno[]);
      }
    };

    void inicializar();
    const intervalo = setInterval(() => {
      void cargarEntregas();
    }, 10000);

    return () => {
      activo = false;
      clearInterval(intervalo);
    };
  }, [codigoActividad, cargarEntregas]);

  const rankingOrdenado = useMemo(() => {
    return [...entregas]
      .map((item) => ({
        ...item,
        puntuacionCalculada: obtenerPuntuacionAlumno(item),
      }))
      .sort((a, b) => {
        if (b.puntuacionCalculada !== a.puntuacionCalculada) {
          return b.puntuacionCalculada - a.puntuacionCalculada;
        }
        if (a.superada !== b.superada) {
          return a.superada ? -1 : 1;
        }
        return a.intentos - b.intentos;
      });
  }, [entregas]);

  const incidenciasAlumnos = useMemo(() => {
    return rankingOrdenado.filter(
      (item) => Boolean(item.ultima_evaluacion?.comentario_alumno?.trim())
    );
  }, [rankingOrdenado]);

  const copiarEnlace = () => {
    navigator.clipboard.writeText(enlaceAlumno);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 3000);
  };

  const badgeNivel = (nivel: string) => {
    switch (nivel) {
      case "Altamente Conseguido":
        return "bg-emerald-100 text-emerald-950 border-emerald-300";
      case "Conseguido":
        return "bg-teal-100 text-teal-950 border-teal-300";
      case "Bajamente Conseguido":
        return "bg-amber-100 text-amber-950 border-amber-300";
      default:
        return "bg-rose-100 text-rose-950 border-rose-300";
    }
  };

  const badgePuntuacion = (puntos: number) => {
    if (puntos >= 8.5) return "bg-emerald-600 text-white border-emerald-700";
    if (puntos >= 6.5) return "bg-teal-600 text-white border-teal-700";
    if (puntos >= 5) return "bg-amber-500 text-white border-amber-600";
    return "bg-rose-600 text-white border-rose-700";
  };

  const medallaPosicion = (index: number) => {
    if (index === 0) return "🥇";
    if (index === 1) return "🥈";
    if (index === 2) return "🥉";
    return `#${index + 1}`;
  };

  return (
    <div className="mt-6 bg-indigo-50/75 border-2 border-indigo-200 rounded-2xl p-4 sm:p-6 space-y-5 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-indigo-200 pb-4">
        <div className="space-y-1">
          <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-800 block">
            🏆 Ranking del Aula en Vivo · {tituloActividad}
          </span>
          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <span className="text-sm font-semibold text-slate-800">
              Código para el alumnado:
            </span>
            <span className="font-mono text-base sm:text-lg font-extrabold bg-indigo-950 text-white px-3.5 py-1 rounded-xl tracking-wide shadow-2xs">
              {codigoActividad}
            </span>
            <span
              className={`text-xs font-extrabold px-3 py-1 rounded-full border ${
                bloqueoSecuencial
                  ? "bg-indigo-100 text-indigo-950 border-indigo-300"
                  : "bg-white text-slate-800 border-slate-300"
              }`}
            >
              {bloqueoSecuencial ? "🔒 Avance secuencial" : "🔓 Avance libre"}
            </span>
            {incidenciasAlumnos.length > 0 && (
              <span className="text-xs font-extrabold px-3 py-1 rounded-full bg-amber-100 text-amber-950 border border-amber-400">
                💬 {incidenciasAlumnos.length}{" "}
                {incidenciasAlumnos.length === 1
                  ? "incidencia reportada"
                  : "incidencias reportadas"}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copiarEnlace}
            className="text-xs sm:text-sm font-bold bg-white border border-indigo-300 hover:bg-indigo-100 text-indigo-950 px-3.5 py-2 rounded-xl shadow-2xs transition cursor-pointer"
          >
            {copiado ? "✓ Enlace copiado" : "🔗 Copiar enlace"}
          </button>
          <button
            type="button"
            onClick={cargarEntregas}
            disabled={cargando}
            className="text-xs sm:text-sm font-bold bg-indigo-700 hover:bg-indigo-600 text-white px-3.5 py-2 rounded-xl shadow-2xs transition cursor-pointer"
          >
            {cargando ? "Actualizando..." : "🔄 Actualizar ranking"}
          </button>
        </div>
      </div>

      {rankingOrdenado.length === 0 ? (
        <p className="text-sm text-slate-700 py-2 leading-relaxed">
          Aún no ha entrado ningún alumno/a. Comparte el enlace{" "}
          <span className="font-mono font-semibold underline text-indigo-900">
            {enlaceAlumno}
          </span>{" "}
          o proyecta el código <strong>{codigoActividad}</strong>.
        </p>
      ) : (
        <>
          <div className="bg-white rounded-2xl border border-indigo-200/80 shadow-2xs overflow-hidden">
            <table className="w-full table-fixed text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] uppercase tracking-tight text-slate-700">
                  <th className="w-[7%] py-3 px-2 text-center font-extrabold">Pos.</th>
                  <th className="w-[11%] py-3 px-2 text-center font-extrabold text-indigo-950 bg-indigo-100/70">
                    Puntos
                  </th>
                  <th className="w-[18%] py-3 px-2 font-extrabold">Alumno/a</th>
                  <th className="w-[17%] py-3 px-2 text-center font-extrabold">Progreso</th>
                  <th className="w-[8%] py-3 px-1 text-center font-extrabold">Entr.</th>
                  <th className="w-[13%] py-3 px-1.5 text-center font-extrabold">Comprensión</th>
                  <th className="w-[13%] py-3 px-1.5 text-center font-extrabold">Expresión</th>
                  <th className="w-[13%] py-3 px-2 text-center font-extrabold">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70">
                {rankingOrdenado.map((e, idx) => {
                  const nivelComp = e.nivel_comprension || e.nivel_logro;
                  const nivelExpr = e.nivel_expresion || e.nivel_logro;
                  const comentarioAlu = e.ultima_evaluacion?.comentario_alumno?.trim();
                  const abierto = alumnoIncidenciaAbierta === e.id;

                  const progreso = e.ultima_evaluacion?.progreso_pasos;
                  const dominados = progreso?.dominados ?? 0;
                  const totalPasos = progreso?.total ?? 0;
                  const porcentaje =
                    totalPasos > 0 ? Math.round((dominados / totalPasos) * 100) : 0;
                  const todosDominados = totalPasos > 0 && dominados >= totalPasos;

                  return (
                    <React.Fragment key={e.id}>
                      <tr
                        className={`transition ${
                          idx === 0
                            ? "bg-amber-50/50 hover:bg-amber-50"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <td className="py-2.5 px-2 text-center font-extrabold text-sm text-slate-800">
                          {medallaPosicion(idx)}
                        </td>

                        <td className="py-2.5 px-2 text-center bg-indigo-50/40">
                          <span
                            className={`inline-block font-mono text-xs sm:text-sm font-extrabold px-2.5 py-1 rounded-xl border shadow-2xs ${badgePuntuacion(
                              e.puntuacionCalculada
                            )}`}
                          >
                            {e.puntuacionCalculada.toFixed(1)}
                          </span>
                        </td>

                        <td className="py-2.5 px-2 font-bold text-slate-900 break-words leading-tight">
                          <div className="flex flex-col items-start gap-1">
                            <span>{e.nombre_alumno}</span>
                            {comentarioAlu && (
                              <button
                                type="button"
                                onClick={() =>
                                  setAlumnoIncidenciaAbierta(abierto ? null : e.id)
                                }
                                title={comentarioAlu}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 cursor-pointer transition"
                              >
                                💬 {abierto ? "Ocultar nota" : "Ver incidencia"}
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-2 text-center">
                          {totalPasos > 0 ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] font-bold text-slate-800">
                                <span>
                                  {dominados}/{totalPasos}
                                </span>
                                <span className="text-indigo-700">{porcentaje}%</span>
                              </div>
                              <div className="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden">
                                <div
                                  className={`h-full transition-all duration-300 ${
                                    e.superada || todosDominados
                                      ? "bg-emerald-600"
                                      : "bg-indigo-600"
                                  }`}
                                  style={{ width: `${porcentaje}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] font-medium text-slate-500">En curso</span>
                          )}
                        </td>

                        <td
                          title="Entregas globales realizadas"
                          className="py-2.5 px-1 text-center font-mono text-[11px] font-bold text-slate-700"
                        >
                          {e.intentos}/10
                        </td>

                        <td className="py-2.5 px-1.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border leading-tight ${badgeNivel(
                              nivelComp
                            )}`}
                          >
                            {nivelComp}
                          </span>
                        </td>

                        <td className="py-2.5 px-1.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border leading-tight ${badgeNivel(
                              nivelExpr
                            )}`}
                          >
                            {nivelExpr}
                          </span>
                        </td>

                        <td className="py-2.5 px-2 text-center">
                          {e.superada ? (
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-950 border border-emerald-300 leading-tight">
                              ✅ Superada
                            </span>
                          ) : e.intentos >= 10 ? (
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-950 border border-rose-300 leading-tight">
                              ⛔ Agotados
                            </span>
                          ) : todosDominados ? (
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-950 border border-indigo-300 leading-tight">
                              📤 Entregar
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-950 border border-amber-300 leading-tight">
                              ⏳ Activo
                            </span>
                          )}
                        </td>
                      </tr>

                      {comentarioAlu && abierto && (
                        <tr className="bg-amber-50/90">
                          <td colSpan={8} className="px-4 py-3 border-t border-amber-200">
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-950 block">
                                  💬 Observación / Incidencia de {e.nombre_alumno}:
                                </span>
                                <p className="text-xs sm:text-sm text-slate-900 leading-relaxed whitespace-pre-wrap">
                                  {comentarioAlu}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setAlumnoIncidenciaAbierta(null)}
                                className="text-xs font-bold text-amber-900 hover:text-amber-950 shrink-0 cursor-pointer"
                              >
                                ✕ Cerrar
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Resumen inferior de todas las incidencias/comentarios reportados en el aula */}
          {incidenciasAlumnos.length > 0 && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-950">
                💬 Incidencias y comentarios del alumnado ({incidenciasAlumnos.length})
              </div>
              <div className="space-y-2">
                {incidenciasAlumnos.map((alu) => (
                  <div
                    key={`inc-${alu.id}`}
                    className="bg-white border border-amber-200 rounded-xl p-3 text-xs sm:text-sm space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-extrabold text-indigo-950">
                        {alu.nombre_alumno}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Nota: {alu.puntuacionCalculada.toFixed(1)} · {alu.nivel_logro}
                      </span>
                    </div>
                    <p className="text-slate-800 leading-relaxed whitespace-pre-wrap">
                      {alu.ultima_evaluacion?.comentario_alumno}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}