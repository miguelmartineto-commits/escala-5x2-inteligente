// Regras da escala 5x2: cálculo de jornada, ciclo 21→20, sugestão de folgas e alertas.
import { z } from "zod";

export type Turno = { inicio: string; ref_inicio: string; ref_fim: string; termino: string };
export type TipoDia = "util" | "sabado" | "domingo";
export type Horarios = Record<TipoDia, Turno | null>;
export type MarkKind = "folga" | "ferias" | "atestado";
export type Colaborador = {
  id: string;
  name: string;
  registration: string;
  job_function: string;
  /** Grupo em que a pessoa conta para a cobertura; igual à função, salvo folguistas. */
  grupo: string;
  /** Folguista: em cada dia assume a jornada de quem está cobrindo no grupo. */
  folguista: boolean;
  schedule: Horarios;
};
/** colaborador → (data ISO → marcação) */
export type Marks = Map<string, Map<string, MarkKind>>;

export const JORNADA_DIARIA_MIN = 8 * 60 + 24;
export const LIMITE_SEMANAL_MIN = 44 * 60;
export const MAX_DIAS_SEGUIDOS = 6;

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const turnoSchema = z.object({
  inicio: hora,
  ref_inicio: hora,
  ref_fim: hora,
  termino: hora,
});

export function normalizarHorarios(raw: unknown): Horarios {
  const obj = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const ler = (k: TipoDia): Turno | null => {
    const r = turnoSchema.safeParse(obj[k]);
    return r.success ? r.data : null;
  };
  return { util: ler("util"), sabado: ler("sabado"), domingo: ler("domingo") };
}

export function toMin(h: string): number {
  const [a, b] = h.split(":");
  return Number(a) * 60 + Number(b);
}

/** Minutos trabalhados e de intervalo de um turno; aceita turnos que viram a meia-noite. */
export function turnoMinutos(t: Turno): { trabalho: number; intervalo: number } {
  const inicio = toMin(t.inicio);
  let prev = inicio;
  const avancar = (h: string) => {
    let m = toMin(h);
    while (m < prev) m += 1440;
    prev = m;
    return m;
  };
  const refInicio = avancar(t.ref_inicio);
  const refFim = avancar(t.ref_fim);
  const termino = avancar(t.termino);
  return { trabalho: refInicio - inicio + (termino - refFim), intervalo: refFim - refInicio };
}

export function fmtHoras(min: number): string {
  const sinal = min < 0 ? "-" : "";
  const abs = Math.round(Math.abs(min));
  return `${sinal}${Math.floor(abs / 60)}h${String(abs % 60).padStart(2, "0")}`;
}

export function fmtData(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

const DAY = 86_400_000;
const parse = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(iso: string, n: number): string {
  return toIso(parse(iso) + n * DAY);
}

/** 0 = segunda … 6 = domingo */
export function diaSemana(iso: string): number {
  return (new Date(parse(iso)).getUTCDay() + 6) % 7;
}

export function tipoDia(iso: string): TipoDia {
  const d = diaSemana(iso);
  return d === 5 ? "sabado" : d === 6 ? "domingo" : "util";
}

export const LETRA_DIA = ["S", "T", "Q", "Q", "S", "S", "D"] as const;

function partesCiclo(ciclo: string): [number, number] {
  const [y, m] = ciclo.split("-");
  return [Number(y), Number(m)];
}

/** Dias do ciclo "AAAA-MM": do dia 21 desse mês ao dia 20 do mês seguinte. */
export function cicloDias(ciclo: string): string[] {
  const [y, m] = partesCiclo(ciclo);
  const fim = Date.UTC(y, m, 20);
  const dias: string[] = [];
  for (let t = Date.UTC(y, m - 1, 21); t <= fim; t += DAY) dias.push(toIso(t));
  return dias;
}

export function cicloVizinho(ciclo: string, delta: number): string {
  const [y, m] = partesCiclo(ciclo);
  return toIso(Date.UTC(y, m - 1 + delta, 21)).slice(0, 7);
}

/** Ciclo cujo dia 21 está mais perto de hoje (o que está começando ou acabou de começar). */
export function cicloMaisProximo(hoje: string): string {
  const base = hoje.slice(0, 7);
  const t = parse(hoje);
  let melhor = base;
  let dist = Infinity;
  for (const c of [cicloVizinho(base, -1), base, cicloVizinho(base, 1)]) {
    const d = Math.abs(parse(`${c}-21`) - t);
    if (d < dist) {
      dist = d;
      melhor = c;
    }
  }
  return melhor;
}

export function turnoDoDia(c: Colaborador, iso: string): Turno | null {
  return c.schedule[tipoDia(iso)] ?? c.schedule.util;
}

export type Regime = "fim_de_semana" | "domingo_segunda" | "rodizio";

/** Quem não tem horário de domingo folga sempre nesse dia; os demais entram no rodízio de domingos. */
export function regimeFolga(c: Colaborador): Regime {
  if (c.schedule.domingo) return "rodizio";
  return c.schedule.sabado ? "domingo_segunda" : "fim_de_semana";
}

function agruparPorFuncao(colaboradores: Colaborador[]): Map<string, Colaborador[]> {
  const grupos = new Map<string, Colaborador[]>();
  for (const c of colaboradores) {
    const g = grupos.get(c.grupo);
    if (g) g.push(c);
    else grupos.set(c.grupo, [c]);
  }
  return grupos;
}

/**
 * Sugere duas folgas por semana (5x2) para cada colaborador; não precisam ser seguidas.
 * Para cada semana escolhe o par de dias que mantém a cobertura mínima da função,
 * não deixa passar de 6 dias seguidos de trabalho, espalha as folgas pela semana
 * e garante um domingo de folga no ciclo a quem trabalha aos domingos.
 * Dias sem horário cadastrado (sábado ou domingo) são sempre folga.
 */
export function sugerirFolgas(args: {
  colaboradores: Colaborador[];
  dias: string[];
  minPorFuncao: Record<string, number>;
  bloqueados?: Marks;
}): Map<string, string[]> {
  const { colaboradores, dias, minPorFuncao, bloqueados } = args;
  const resultado = new Map<string, string[]>();
  const primeiro = dias[0];
  const ultimo = dias.at(-1);
  if (!primeiro || !ultimo) return resultado;

  const noCiclo = new Set(dias);
  const semanas: string[] = [];
  for (let s = addDays(primeiro, -diaSemana(primeiro)); s <= ultimo; s = addDays(s, 7)) {
    semanas.push(s);
  }
  const semanasComDomingo = semanas
    .map((s, i) => (noCiclo.has(addDays(s, 6)) ? i : -1))
    .filter((i) => i >= 0);
  const pares: [number, number][] = [];
  for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) pares.push([a, b]);

  for (const [funcao, membros] of agruparPorFuncao(colaboradores)) {
    const min = minPorFuncao[funcao] ?? 1;
    const n = membros.length;
    const ordem = [...membros].sort((x, y) => x.name.localeCompare(y.name));
    const fora = new Map<string, number>();
    const folgas = new Map<string, Set<string>>(ordem.map((m) => [m.id, new Set<string>()]));
    const ultimaFolga = new Map<string, number>();
    const parAnterior = new Map<string, number>();

    semanas.forEach((s, w) => {
      const alvoDomingo = (i: number) =>
        semanasComDomingo.length > 0 && semanasComDomingo[i % semanasComDomingo.length] === w;
      // Primeiro quem tem menos escolha: dias fixos de folga, depois quem está na vez do domingo.
      const fila = ordem
        .map((m, i) => ({
          m,
          i,
          domingo: regimeFolga(m) === "rodizio" && alvoDomingo(i),
          obrigatorios: [5, 6].filter((d) => m.schedule[d === 5 ? "sabado" : "domingo"] === null),
        }))
        .sort(
          (x, y) =>
            // Folguistas escolhem por último, nos dias em que menos gente do grupo está fora.
            Number(x.m.folguista) - Number(y.m.folguista) ||
            y.obrigatorios.length - x.obrigatorios.length || Number(y.domingo) - Number(x.domingo) || x.i - y.i,
        );

      for (const { m, i, domingo, obrigatorios } of fila) {
        const base = w * 7;
        const anterior = ultimaFolga.get(m.id);
        let melhor: [number, number] = [5, 6];
        let menor = Infinity;
        for (const [a, b] of pares) {
          if (!obrigatorios.every((d) => d === a || d === b)) continue;
          let custo = 0;
          for (const d of [a, b]) {
            const jaFora = fora.get(addDays(s, d)) ?? 0;
            if (n - jaFora - 1 < min) custo += 1000;
            custo += jaFora * 10;
          }
          const antesDaPrimeira = anterior === undefined ? a : base + a - anterior - 1;
          if (antesDaPrimeira > MAX_DIAS_SEGUIDOS) custo += 500;
          if (domingo && b !== 6) custo += 200;
          if (b - a > 1) custo += 3;
          if (parAnterior.get(m.id) === a) custo += 1;
          custo += (((a - i - w) % 7) + 7) % 7 / 100;
          if (custo < menor) {
            menor = custo;
            melhor = [a, b];
          }
        }
        for (const d of melhor) {
          const dia = addDays(s, d);
          folgas.get(m.id)?.add(dia);
          fora.set(dia, (fora.get(dia) ?? 0) + 1);
        }
        ultimaFolga.set(m.id, base + melhor[1]);
        parAnterior.set(m.id, melhor[0]);
      }
    });

    for (const m of membros) {
      const bloqueio = bloqueados?.get(m.id);
      const lista = [...(folgas.get(m.id) ?? [])]
        .filter((d) => noCiclo.has(d) && !bloqueio?.has(d))
        .sort();
      resultado.set(m.id, lista);
    }
  }
  return resultado;
}

export type Resumo = {
  diasTrab: number;
  folgas: number;
  domFolga: number;
  afastamentos: number;
  minutos: number;
  mediaSemanal: number;
};

/** folguista → (dia → colaborador que ele cobre) */
export type Coberturas = Map<string, Map<string, Colaborador>>;

/**
 * Em cada dia, cada folguista que está trabalhando cobre um titular do mesmo grupo
 * que está de folga, férias ou atestado e que teria jornada nesse dia.
 * Um folguista cobre uma pessoa por dia; os titulares são atendidos na ordem da lista.
 */
export function coberturasFolguistas(colaboradores: Colaborador[], dias: string[], marks: Marks): Coberturas {
  const coberturas: Coberturas = new Map();
  for (const membros of agruparPorFuncao(colaboradores).values()) {
    const folguistas = membros.filter((m) => m.folguista);
    if (folguistas.length === 0) continue;
    const titulares = membros.filter((m) => !m.folguista);
    for (const f of folguistas) coberturas.set(f.id, new Map());
    for (const d of dias) {
      const tipo = tipoDia(d);
      const ausentes = titulares.filter((t) => marks.get(t.id)?.has(d) && t.schedule[tipo] !== null);
      const livres = folguistas.filter((f) => !marks.get(f.id)?.has(d));
      ausentes.slice(0, livres.length).forEach((t, i) => {
        const f = livres[i];
        if (f) coberturas.get(f.id)?.set(d, t);
      });
    }
  }
  return coberturas;
}

/** Jornada do dia: a de quem o folguista cobre, ou a própria quando não cobre ninguém. */
export function turnoEfetivo(c: Colaborador, iso: string, cobrindo?: Map<string, Colaborador>): Turno | null {
  const alvo = cobrindo?.get(iso);
  return alvo ? turnoDoDia(alvo, iso) : turnoDoDia(c, iso);
}

export function resumoColaborador(
  c: Colaborador,
  dias: string[],
  marcas: Map<string, MarkKind> | undefined,
  cobrindo?: Map<string, Colaborador>,
): Resumo {
  const r: Resumo = { diasTrab: 0, folgas: 0, domFolga: 0, afastamentos: 0, minutos: 0, mediaSemanal: 0 };
  for (const d of dias) {
    const k = marcas?.get(d);
    if (k === "folga") {
      r.folgas++;
      if (diaSemana(d) === 6) r.domFolga++;
    } else if (k) {
      r.afastamentos++;
    } else {
      r.diasTrab++;
      const t = turnoEfetivo(c, d, cobrindo);
      if (t) r.minutos += turnoMinutos(t).trabalho;
    }
  }
  r.mediaSemanal = dias.length > 0 ? r.minutos / (dias.length / 7) : 0;
  return r;
}

/** Uma função só precisa de cobertura nos tipos de dia em que alguém dela tem horário. */
export function funcaoOpera(membros: Colaborador[], tipo: TipoDia): boolean {
  return membros.some((m) => m.schedule[tipo] !== null);
}

export function trabalhandoNoDia(membros: Colaborador[], dia: string, marks: Marks): number {
  return membros.filter((m) => !marks.get(m.id)?.has(dia)).length;
}

export type Alerta = { nivel: "critico" | "atencao" | "info"; titulo: string; detalhe: string };

function listarDias(dias: string[]): string {
  const txt = dias.slice(0, 8).map(fmtData).join(", ");
  return dias.length > 8 ? `${txt} e mais ${dias.length - 8}` : txt;
}

export function gerarAlertas(args: {
  colaboradores: Colaborador[];
  dias: string[];
  marks: Marks;
  minPorFuncao: Record<string, number>;
}): Alerta[] {
  const { colaboradores, dias, marks, minPorFuncao } = args;
  const alertas: Alerta[] = [];
  const noCiclo = new Set(dias);
  const semanasCheias = dias.filter((d) => diaSemana(d) === 0 && noCiclo.has(addDays(d, 6)));

  const semFolga = colaboradores.filter(
    (c) => ![...(marks.get(c.id)?.values() ?? [])].includes("folga"),
  );
  if (semFolga.length > 0) {
    alertas.push({
      nivel: "critico",
      titulo: `${semFolga.length} ${semFolga.length === 1 ? "colaborador sem folga" : "colaboradores sem folga"} no ciclo`,
      detalhe: 'Use "Sugerir folgas 5x2" para distribuir duas folgas por semana.',
    });
  }

  for (const [funcao, membros] of agruparPorFuncao(colaboradores)) {
    const min = minPorFuncao[funcao] ?? 1;
    if (min <= 0) continue;
    const descobertos = dias.filter(
      (d) => funcaoOpera(membros, tipoDia(d)) && trabalhandoNoDia(membros, d, marks) < min,
    );
    if (descobertos.length === 0) continue;
    const sozinho = membros.length <= min;
    alertas.push({
      nivel: "critico",
      titulo: `${funcao}: ${descobertos.length} ${descobertos.length === 1 ? "dia" : "dias"} abaixo do mínimo de ${min}`,
      detalhe: sozinho
        ? `A equipe tem ${membros.length} ${membros.length === 1 ? "pessoa" : "pessoas"}: para cobrir as folgas é preciso um folguista. Dias: ${listarDias(descobertos)}.`
        : `Troque uma folga nestes dias: ${listarDias(descobertos)}.`,
    });
  }

  const semFolgaIds = new Set(semFolga.map((c) => c.id));
  const coberturas = coberturasFolguistas(colaboradores, dias, marks);
  for (const c of colaboradores) {
    const marcas = marks.get(c.id);
    if (!c.schedule.util) {
      alertas.push({
        nivel: "atencao",
        titulo: `${c.name}: sem horário cadastrado`,
        detalhe: "Preencha o horário em Colaboradores para calcular a carga horária.",
      });
    }
    if (semFolgaIds.has(c.id)) continue;

    let seguidos = 0;
    let maior = 0;
    for (const d of dias) {
      seguidos = marcas?.has(d) ? 0 : seguidos + 1;
      if (seguidos > maior) maior = seguidos;
    }
    if (maior > MAX_DIAS_SEGUIDOS) {
      alertas.push({
        nivel: "critico",
        titulo: `${c.name}: ${maior} dias seguidos de trabalho`,
        detalhe: `O limite é de ${MAX_DIAS_SEGUIDOS} dias seguidos antes de uma folga.`,
      });
    }

    const foraDoPadrao = semanasCheias.filter((s) => {
      let folgas = 0;
      for (let i = 0; i < 7; i++) {
        const k = marcas?.get(addDays(s, i));
        if (k === "folga") folgas++;
        else if (k) return false;
      }
      return folgas !== 2;
    });
    if (foraDoPadrao.length > 0) {
      alertas.push({
        nivel: "atencao",
        titulo: `${c.name}: ${foraDoPadrao.length} ${foraDoPadrao.length === 1 ? "semana fora" : "semanas fora"} do 5x2`,
        detalhe: `Semanas iniciadas em ${listarDias(foraDoPadrao)} não têm exatamente 2 folgas.`,
      });
    }

    const r = resumoColaborador(c, dias, marcas, coberturas.get(c.id));
    if (r.domFolga === 0 && regimeFolga(c) === "rodizio") {
      alertas.push({
        nivel: "atencao",
        titulo: `${c.name}: nenhum domingo de folga no ciclo`,
        detalhe: "Mova uma das folgas para um domingo.",
      });
    }
    if (r.mediaSemanal > LIMITE_SEMANAL_MIN) {
      alertas.push({
        nivel: "atencao",
        titulo: `${c.name}: média de ${fmtHoras(r.mediaSemanal)} por semana`,
        detalhe: "Acima de 44h semanais.",
      });
    }
  }
  return alertas;
}
