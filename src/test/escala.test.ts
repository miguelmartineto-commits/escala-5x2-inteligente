import { describe, expect, it } from "vitest";

import {
  addDays,
  cicloDias,
  cicloMaisProximo,
  diaSemana,
  coberturasFolguistas,
  gerarAlertas,
  resumoColaborador,
  sugerirFolgas,
  turnoMinutos,
  type Colaborador,
  type Marks,
  type Turno,
} from "@/lib/escala";

const noite: Turno = { inicio: "19:00", ref_inicio: "22:00", ref_fim: "23:00", termino: "04:24" };
const dia: Turno = { inicio: "06:30", ref_inicio: "12:20", ref_fim: "13:32", termino: "16:06" };

const pessoa = (id: string, funcao: string, fds: boolean): Colaborador => ({
  id,
  name: id,
  registration: id,
  job_function: funcao,
  grupo: funcao,
  folguista: false,
  schedule: fds ? { util: noite, sabado: noite, domingo: noite } : { util: dia, sabado: null, domingo: null },
});

const dias = cicloDias("2026-12");
const equipe = ["a", "b", "c", "d", "e"].map((id) => pessoa(id, "NOTURNO", true));
const semanasCheias = dias.filter((d) => diaSemana(d) === 0 && dias.includes(addDays(d, 6)));

describe("jornada", () => {
  it("soma 8h24 num turno que vira a meia-noite, com 1h de intervalo", () => {
    expect(turnoMinutos(noite)).toEqual({ trabalho: 504, intervalo: 60 });
  });
  it("soma 8h24 no turno diurno com 1h12 de intervalo", () => {
    expect(turnoMinutos(dia)).toEqual({ trabalho: 504, intervalo: 72 });
  });
});

describe("ciclo", () => {
  it("vai do dia 21 ao dia 20 do mês seguinte", () => {
    expect(dias[0]).toBe("2026-12-21");
    expect(dias.at(-1)).toBe("2027-01-20");
    expect(dias).toHaveLength(31);
  });
  it("escolhe o ciclo com o dia 21 mais próximo", () => {
    expect(cicloMaisProximo("2026-12-17")).toBe("2026-12");
    expect(cicloMaisProximo("2026-12-02")).toBe("2026-11");
  });
});

describe("sugestão de folgas 5x2", () => {
  const sugestao = sugerirFolgas({ colaboradores: equipe, dias, minPorFuncao: { NOTURNO: 1 } });

  it("dá exatamente 2 folgas em cada semana cheia", () => {
    for (const c of equipe) {
      const folgas = sugestao.get(c.id) ?? [];
      for (const s of semanasCheias) {
        const daSemana = folgas.filter((d) => d >= s && d <= addDays(s, 6));
        expect(daSemana).toHaveLength(2);
      }
    }
  });

  it("nunca passa de 6 dias seguidos de trabalho", () => {
    for (const c of equipe) {
      const folgas = new Set(sugestao.get(c.id));
      let seguidos = 0;
      for (const d of dias) {
        seguidos = folgas.has(d) ? 0 : seguidos + 1;
        expect(seguidos).toBeLessThanOrEqual(6);
      }
    }
  });

  it("dá um domingo de folga a todos e mantém a cobertura mínima todos os dias", () => {
    for (const c of equipe) {
      expect((sugestao.get(c.id) ?? []).some((d) => diaSemana(d) === 6)).toBe(true);
    }
    for (const d of dias) {
      const fora = equipe.filter((c) => sugestao.get(c.id)?.includes(d)).length;
      expect(equipe.length - fora).toBeGreaterThanOrEqual(1);
    }
  });

  it("respeita uma cobertura mínima maior", () => {
    const s = sugerirFolgas({ colaboradores: equipe, dias, minPorFuncao: { NOTURNO: 3 } });
    for (const d of dias) {
      const fora = equipe.filter((c) => s.get(c.id)?.includes(d)).length;
      expect(equipe.length - fora).toBeGreaterThanOrEqual(3);
    }
  });

  it("folga sábado e domingo quem não tem horário de fim de semana", () => {
    const s = sugerirFolgas({
      colaboradores: [pessoa("x", "DIURNO", false)],
      dias,
      minPorFuncao: { DIURNO: 1 },
    });
    expect((s.get("x") ?? []).every((d) => diaSemana(d) >= 5)).toBe(true);
    expect(s.get("x")).toHaveLength(8);
  });

  it("folga todo domingo e mais um dia quem só não tem horário de domingo", () => {
    const y: Colaborador = { ...pessoa("y", "DIURNO", false), schedule: { util: dia, sabado: dia, domingo: null } };
    const s = sugerirFolgas({ colaboradores: [y], dias, minPorFuncao: { DIURNO: 0 } });
    const folgas = s.get("y") ?? [];
    for (const d of dias.filter((x) => diaSemana(x) === 6)) expect(folgas).toContain(d);
    for (const sem of semanasCheias) {
      expect(folgas.filter((d) => d >= sem && d <= addDays(sem, 6))).toHaveLength(2);
    }
  });

  it("mantém o sábado coberto por quem tem horário de sábado", () => {
    const sab: Colaborador = { ...pessoa("a-sab", "DIURNO", false), schedule: { util: dia, sabado: dia, domingo: null } };
    const grupo = [sab, pessoa("m", "DIURNO", false), pessoa("t", "DIURNO", false)];
    const s = sugerirFolgas({ colaboradores: grupo, dias, minPorFuncao: { DIURNO: 1 } });
    for (const d of dias.filter((x) => diaSemana(x) === 5)) expect(s.get("a-sab")).not.toContain(d);
  });

  it("não marca folga em dia de férias", () => {
    const bloqueados: Marks = new Map([["a", new Map([["2026-12-26", "ferias"]])]]);
    const s = sugerirFolgas({ colaboradores: equipe, dias, minPorFuncao: { NOTURNO: 1 }, bloqueados });
    expect(s.get("a")).not.toContain("2026-12-26");
  });
});

describe("folguista", () => {
  it("conta na cobertura do grupo em que foi colocado, mesmo com outro cargo", () => {
    const lavador: Colaborador = { ...pessoa("lav", "LAVADOR", true), grupo: "NOTURNO" };
    const grupo = [pessoa("n1", "NOTURNO", true), lavador];
    const s = sugerirFolgas({ colaboradores: grupo, dias, minPorFuncao: { NOTURNO: 1 } });
    for (const d of dias) {
      expect(grupo.filter((c) => !s.get(c.id)?.includes(d)).length).toBeGreaterThanOrEqual(1);
    }
    const marks: Marks = new Map(
      grupo.map((c) => [c.id, new Map((s.get(c.id) ?? []).map((d) => [d, "folga"] as const))]),
    );
    const alertas = gerarAlertas({ colaboradores: grupo, dias, marks, minPorFuncao: { NOTURNO: 1, LAVADOR: 1 } });
    expect(alertas.filter((a) => a.titulo.includes("abaixo do mínimo"))).toEqual([]);
  });
});

describe("folguista assume a jornada de quem cobre", () => {
  const longo: Turno = { inicio: "03:30", ref_inicio: "09:00", ref_fim: "10:00", termino: "13:30" };
  const t1: Colaborador = { ...pessoa("t1", "G", true), schedule: { util: longo, sabado: longo, domingo: longo } };
  const t2 = pessoa("t2", "G", true);
  const fol: Colaborador = { ...pessoa("fol", "LAVADOR", true), grupo: "G", folguista: true };
  const grupo = [t1, t2, fol];

  it("usa a jornada de 9h do titular no dia em que o cobre e a própria nos outros dias", () => {
    const marks: Marks = new Map([["t1", new Map([["2026-12-22", "folga"]])]]);
    const cob = coberturasFolguistas(grupo, dias, marks);
    expect(cob.get("fol")?.get("2026-12-22")?.id).toBe("t1");
    expect(cob.get("fol")?.size).toBe(1);
    expect(resumoColaborador(fol, dias, undefined, cob.get("fol")).minutos).toBe(30 * 504 + 540);
  });

  it("cobre uma pessoa por dia e não cobre ninguém quando está de folga", () => {
    const marks: Marks = new Map([
      ["t1", new Map([["2026-12-22", "folga"], ["2026-12-23", "atestado"]])],
      ["t2", new Map([["2026-12-22", "folga"]])],
      ["fol", new Map([["2026-12-23", "folga"]])],
    ]);
    const cob = coberturasFolguistas(grupo, dias, marks).get("fol");
    expect(cob?.get("2026-12-22")?.id).toBe("t1");
    expect(cob?.has("2026-12-23")).toBe(false);
  });

  it("não cobre quem não teria jornada naquele dia", () => {
    const semFds = pessoa("d", "G2", false);
    const f2: Colaborador = { ...pessoa("f2", "G2", true), folguista: true };
    const marks: Marks = new Map([["d", new Map([["2026-12-26", "folga"]])]]);
    expect(coberturasFolguistas([semFds, f2], dias, marks).get("f2")?.size).toBe(0);
  });
});

describe("alertas", () => {
  it("avisa quando ninguém tem folga e quando a função fica descoberta", () => {
    const semFolgas = gerarAlertas({ colaboradores: equipe, dias, marks: new Map(), minPorFuncao: { NOTURNO: 1 } });
    expect(semFolgas[0]?.titulo).toContain("5 colaboradores sem folga");

    const sozinho = [pessoa("s", "LAVADOR", true)];
    const sug = sugerirFolgas({ colaboradores: sozinho, dias, minPorFuncao: { LAVADOR: 1 } });
    const marks: Marks = new Map([["s", new Map((sug.get("s") ?? []).map((d) => [d, "folga"] as const))]]);
    const alertas = gerarAlertas({ colaboradores: sozinho, dias, marks, minPorFuncao: { LAVADOR: 1 } });
    expect(alertas.some((a) => a.titulo.startsWith("LAVADOR") && a.detalhe.includes("folguista"))).toBe(true);
  });

  it("não gera alerta para a equipe com a sugestão aplicada", () => {
    const sug = sugerirFolgas({ colaboradores: equipe, dias, minPorFuncao: { NOTURNO: 1 } });
    const marks: Marks = new Map(
      equipe.map((c) => [c.id, new Map((sug.get(c.id) ?? []).map((d) => [d, "folga"] as const))]),
    );
    expect(gerarAlertas({ colaboradores: equipe, dias, marks, minPorFuncao: { NOTURNO: 1 } })).toEqual([]);
  });
});
