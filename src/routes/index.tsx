import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Eraser, Printer, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { RouteError, RouteNotFound } from "@/components/route-error";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  cicloDias,
  cicloMaisProximo,
  cicloVizinho,
  coberturasFolguistas,
  diaSemana,
  fmtData,
  fmtHoras,
  funcaoOpera,
  gerarAlertas,
  LETRA_DIA,
  LIMITE_SEMANAL_MIN,
  resumoColaborador,
  sugerirFolgas,
  tipoDia,
  trabalhandoNoDia,
  turnoEfetivo,
  type Alerta,
  type Colaborador,
  type MarkKind,
  type Marks,
} from "@/lib/escala";
import {
  coberturaQuery,
  colaboradoresQuery,
  marcacoesQuery,
  salvarMarcacao,
  substituirFolgas,
  type Marcacao,
} from "@/lib/escala-data";
import { cn } from "@/lib/utils";

function hojeIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const descricao =
  "Monte a escala 5x2 do ciclo: marque folgas, férias e atestados, receba sugestões de folgas e veja alertas de cobertura por função.";

export const Route = createFileRoute("/")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { ciclo?: string } => {
    const c = s["ciclo"];
    return typeof c === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(c) ? { ciclo: c } : {};
  },
  loaderDeps: ({ search }) => ({ ciclo: search.ciclo }),
  loader: async ({ context, deps }) => {
    const ciclo = deps.ciclo ?? cicloMaisProximo(hojeIso());
    await Promise.all([
      context.queryClient.ensureQueryData(colaboradoresQuery),
      context.queryClient.ensureQueryData(marcacoesQuery(ciclo)),
      context.queryClient.ensureQueryData(coberturaQuery),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Escala do ciclo · Escalas 5x2 Sancetur" },
      { name: "description", content: descricao },
      { property: "og:title", content: "Escala do ciclo · Escalas 5x2 Sancetur" },
      { property: "og:description", content: descricao },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EscalaPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const SIGLA: Record<MarkKind, string> = { folga: "F", ferias: "FE", atestado: "AT" };
const NOME: Record<MarkKind, string> = { folga: "folga", ferias: "férias", atestado: "atestado" };
const COR: Record<MarkKind, string> = {
  folga: "bg-folga text-folga-foreground",
  ferias: "bg-ferias text-ferias-foreground",
  atestado: "bg-atestado text-atestado-foreground",
};
const NIVEL: Record<Alerta["nivel"], string> = {
  critico: "border-l-destructive",
  atencao: "border-l-folga",
  info: "border-l-ferias",
};

function paraMarks(lista: Marcacao[]): Marks {
  const marks: Marks = new Map();
  for (const m of lista) {
    let doColab = marks.get(m.employee_id);
    if (!doColab) {
      doColab = new Map();
      marks.set(m.employee_id, doColab);
    }
    doColab.set(m.day, m.kind);
  }
  return marks;
}

const faixaTurno = (t: { inicio: string; termino: string } | null) => (t ? `${t.inicio}–${t.termino}` : "sem horário");
const dataLonga = (iso: string) => `${fmtData(iso)}/${iso.slice(0, 4)}`;

function EscalaPage() {
  const search = Route.useSearch();
  const ciclo = search.ciclo ?? cicloMaisProximo(hojeIso());
  const dias = useMemo(() => cicloDias(ciclo), [ciclo]);
  const { data: colaboradores } = useSuspenseQuery(colaboradoresQuery);
  const { data: marcacoes } = useSuspenseQuery(marcacoesQuery(ciclo));
  const { data: minPorFuncao } = useSuspenseQuery(coberturaQuery);
  const qc = useQueryClient();
  const chave = marcacoesQuery(ciclo).queryKey;

  const [pincel, setPincel] = useState<MarkKind>("folga");
  const [proposta, setProposta] = useState<Marcacao[] | null>(null);

  const marks = useMemo(() => paraMarks(marcacoes), [marcacoes]);
  const grupos = useMemo(() => {
    const g = new Map<string, Colaborador[]>();
    for (const c of colaboradores) {
      const lista = g.get(c.grupo);
      if (lista) lista.push(c);
      else g.set(c.grupo, [c]);
    }
    return [...g];
  }, [colaboradores]);
  const coberturas = useMemo(() => coberturasFolguistas(colaboradores, dias, marks), [colaboradores, dias, marks]);
  const alertas = useMemo(
    () => gerarAlertas({ colaboradores, dias, marks, minPorFuncao }),
    [colaboradores, dias, marks, minPorFuncao],
  );
  const totalFolgas = marcacoes.filter((m) => m.kind === "folga").length;

  const alternar = useMutation({
    mutationFn: (v: { m: Marcacao; remover: boolean }) => salvarMarcacao(v.m, v.remover),
    onMutate: async ({ m, remover }) => {
      await qc.cancelQueries({ queryKey: chave });
      const antes = qc.getQueryData(chave);
      qc.setQueryData(chave, (old) => {
        const resto = (old ?? []).filter((x) => !(x.employee_id === m.employee_id && x.day === m.day));
        return remover ? resto : [...resto, m];
      });
      return { antes };
    },
    onError: (_e, _v, ctx) => {
      if (ctx) qc.setQueryData(chave, ctx.antes);
      toast.error("Não foi possível salvar. Tente de novo.");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: chave }),
  });

  const trocarFolgas = useMutation({
    mutationFn: (folgas: Marcacao[]) => substituirFolgas(ciclo, folgas),
    onSuccess: (_d, folgas) => {
      toast.success(folgas.length > 0 ? "Folgas sugeridas aplicadas." : "Folgas do ciclo removidas.");
      setProposta(null);
    },
    onError: () => toast.error("Não foi possível salvar as folgas. Tente de novo."),
    onSettled: () => qc.invalidateQueries({ queryKey: chave }),
  });

  const afastamentos = useMemo(() => marcacoes.filter((m) => m.kind !== "folga"), [marcacoes]);

  function sugerir() {
    const sug = sugerirFolgas({ colaboradores, dias, minPorFuncao, bloqueados: paraMarks(afastamentos) });
    const lista: Marcacao[] = [];
    for (const [employee_id, folgas] of sug) {
      for (const day of folgas) lista.push({ employee_id, day, kind: "folga" });
    }
    setProposta(lista);
  }

  const alertasProposta = useMemo(
    () =>
      proposta
        ? gerarAlertas({ colaboradores, dias, marks: paraMarks([...afastamentos, ...proposta]), minPorFuncao })
        : [],
    [proposta, afastamentos, colaboradores, dias, minPorFuncao],
  );

  const primeiro = dias[0] ?? "";
  const ultimo = dias.at(-1) ?? "";

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">Ciclo de {dias.length} dias</p>
          <div className="mt-1 flex items-center gap-2">
            <Button asChild variant="outline" size="icon" className="print:hidden">
              <Link to="/" search={{ ciclo: cicloVizinho(ciclo, -1) }} aria-label="Ciclo anterior">
                <ChevronLeft />
              </Link>
            </Button>
            <h1 className="font-mono text-xl font-semibold tracking-tight sm:text-2xl">
              {dataLonga(primeiro)} a {dataLonga(ultimo)}
            </h1>
            <Button asChild variant="outline" size="icon" className="print:hidden">
              <Link to="/" search={{ ciclo: cicloVizinho(ciclo, 1) }} aria-label="Próximo ciclo">
                <ChevronRight />
              </Link>
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button onClick={sugerir} disabled={colaboradores.length === 0}>
            <Sparkles /> Sugerir folgas 5x2
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" disabled={totalFolgas === 0}>
                <Eraser /> Limpar folgas
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Limpar as folgas deste ciclo?</AlertDialogTitle>
                <AlertDialogDescription>
                  As {totalFolgas} folgas marcadas entre {dataLonga(primeiro)} e {dataLonga(ultimo)} serão removidas.
                  Férias e atestados continuam.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction onClick={() => trocarFolgas.mutate([])}>Limpar folgas</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer /> Imprimir
          </Button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm print:hidden">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Clique num dia para marcar:</span>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={pincel}
            onValueChange={(v) => {
              if (v === "folga" || v === "ferias" || v === "atestado") setPincel(v);
            }}
          >
            <ToggleGroupItem value="folga">Folga</ToggleGroupItem>
            <ToggleGroupItem value="ferias">Férias</ToggleGroupItem>
            <ToggleGroupItem value="atestado">Atestado</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {(["folga", "ferias", "atestado"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className={cn("grid h-5 w-6 place-items-center rounded-sm font-mono text-[10px] font-semibold", COR[k])}>
                {SIGLA[k]}
              </span>
              {NOME[k]}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="grid h-5 w-6 place-items-center rounded-sm bg-cobre font-mono text-[10px] font-semibold text-cobre-foreground">C</span>
            folguista cobrindo (passe o mouse para ver quem)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="font-mono">•</span> trabalho
          </span>
        </div>
      </div>

      {colaboradores.length === 0 ? (
        <div className="mt-6 rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
          Nenhum colaborador cadastrado.{" "}
          <Link to="/colaboradores" className="font-medium text-primary underline">
            Cadastrar colaboradores
          </Link>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-md border bg-card">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b bg-secondary">
                <th className="sticky left-0 z-10 min-w-72 bg-secondary px-3 py-2 text-left font-semibold">Colaborador</th>
                {dias.map((d) => (
                  <th
                    key={d}
                    title={dataLonga(d)}
                    className={cn(
                      "w-8 min-w-8 px-0 py-1 text-center font-mono font-medium",
                      tipoDia(d) !== "util" && "bg-weekend",
                      d.endsWith("-01") && "border-l-2 border-l-ink/40",
                    )}
                  >
                    <div className="text-[10px] text-muted-foreground">{LETRA_DIA[diaSemana(d)]}</div>
                    <div>{d.slice(8)}</div>
                  </th>
                ))}
                {["Trab.", "Folgas", "Dom.", "C.H. ciclo", "Média/sem."].map((h) => (
                  <th key={h} className="whitespace-nowrap border-l px-2 py-2 text-right font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grupos.map(([funcao, membros]) => {
                const min = minPorFuncao[funcao] ?? 1;
                return (
                  <FragmentoGrupo key={funcao}>
                    <tr className="border-b border-t-2 border-t-ink/20 bg-muted/60">
                      <th className="sticky left-0 z-10 whitespace-nowrap bg-muted px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide">
                        {funcao}
                        <span className="ml-2 font-normal normal-case tracking-normal text-muted-foreground">
                          mín. {min}/dia
                        </span>
                      </th>
                      {dias.map((d) => {
                        const n = trabalhandoNoDia(membros, d, marks);
                        const falta = min > 0 && funcaoOpera(membros, tipoDia(d)) && n < min;
                        return (
                          <td
                            key={d}
                            title={`${n} trabalhando em ${dataLonga(d)}`}
                            className={cn(
                              "text-center font-mono text-[11px]",
                              falta ? "bg-destructive font-semibold text-destructive-foreground" : "text-muted-foreground",
                            )}
                          >
                            {n}
                          </td>
                        );
                      })}
                      <td colSpan={5} className="border-l" />
                    </tr>
                    {membros.map((c) => {
                      const marcas = marks.get(c.id);
                      const cobrindo = coberturas.get(c.id);
                      const r = resumoColaborador(c, dias, marcas, cobrindo);
                      return (
                        <tr key={c.id} className="border-b last:border-b-0 hover:bg-accent/40">
                          <th className="sticky left-0 z-10 max-w-72 truncate bg-card px-3 py-1 text-left font-medium" title={c.name}>
                            {c.name}
                            {c.folguista && (
                              <span className="ml-2 rounded-sm bg-cobre px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cobre-foreground">
                                Folguista
                              </span>
                            )}
                            {c.job_function !== c.grupo && (
                              <span className="ml-2 rounded-sm bg-accent px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent-foreground">
                                {c.job_function}
                              </span>
                            )}
                          </th>
                          {dias.map((d) => {
                            const k = marcas?.get(d);
                            const alvo = k ? undefined : cobrindo?.get(d);
                            return (
                              <td
                                key={d}
                                className={cn(
                                  "p-0.5 text-center",
                                  tipoDia(d) !== "util" && "bg-weekend",
                                  d.endsWith("-01") && "border-l-2 border-l-ink/40",
                                )}
                              >
                                <button
                                  type="button"
                                  aria-label={`${c.name}, ${fmtData(d)}: ${k ? NOME[k] : alvo ? `cobre ${alvo.name}` : "trabalho"}`}
                                  title={k ? NOME[k] : `${alvo ? `Cobre ${alvo.name} · ` : ""}${faixaTurno(turnoEfetivo(c, d, cobrindo))}`}
                                  onClick={() =>
                                    alternar.mutate({
                                      m: { employee_id: c.id, day: d, kind: pincel },
                                      remover: k === pincel,
                                    })
                                  }
                                  className={cn(
                                    "grid h-6 w-7 cursor-pointer place-items-center rounded-sm font-mono text-[10px] font-semibold outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                                    k ? COR[k] : alvo ? "bg-cobre text-cobre-foreground" : "text-muted-foreground/60 hover:bg-accent",
                                  )}
                                >
                                  {k ? SIGLA[k] : alvo ? "C" : "•"}
                                </button>
                              </td>
                            );
                          })}
                          <td className="border-l px-2 text-right font-mono">{r.diasTrab}</td>
                          <td className="border-l px-2 text-right font-mono">{r.folgas}</td>
                          <td className="border-l px-2 text-right font-mono">{r.domFolga}</td>
                          <td className="border-l px-2 text-right font-mono">{fmtHoras(r.minutos)}</td>
                          <td
                            className={cn(
                              "border-l px-2 text-right font-mono",
                              r.mediaSemanal > LIMITE_SEMANAL_MIN && "font-semibold text-destructive",
                            )}
                          >
                            {fmtHoras(r.mediaSemanal)}
                          </td>
                        </tr>
                      );
                    })}
                  </FragmentoGrupo>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-t-ink/30 bg-secondary font-semibold">
                <th className="sticky left-0 z-10 bg-secondary px-3 py-2 text-left">Total trabalhando</th>
                {dias.map((d) => (
                  <td key={d} className="text-center font-mono">
                    {trabalhandoNoDia(colaboradores, d, marks)}
                  </td>
                ))}
                <td colSpan={5} className="border-l" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <section className="mt-8 print:hidden">
        <h2 className="text-base font-semibold">Sugestões e alertas</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {alertas.length === 0
            ? "Nenhum alerta: a escala deste ciclo cumpre o 5x2 e a cobertura mínima."
            : `${alertas.length} ${alertas.length === 1 ? "ponto" : "pontos"} para revisar neste ciclo.`}
        </p>
        <ListaAlertas alertas={alertas} />
      </section>

      <Dialog open={proposta !== null} onOpenChange={(aberto) => !aberto && setProposta(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Aplicar a sugestão de folgas?</DialogTitle>
            <DialogDescription>
              {proposta?.length ?? 0} folgas para {colaboradores.length} colaboradores, duas por semana.
              {totalFolgas > 0 ? ` As ${totalFolgas} folgas já marcadas neste ciclo serão substituídas.` : ""} Férias e
              atestados continuam como estão.
            </DialogDescription>
          </DialogHeader>
          {alertasProposta.length > 0 ? (
            <div>
              <p className="text-sm font-medium">O que a sugestão não consegue resolver sozinha:</p>
              <ListaAlertas alertas={alertasProposta} />
            </div>
          ) : (
            <p className="text-sm">Com a sugestão, todas as funções ficam cobertas e ninguém passa de 6 dias seguidos.</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setProposta(null)}>
              Cancelar
            </Button>
            <Button disabled={trocarFolgas.isPending} onClick={() => proposta && trocarFolgas.mutate(proposta)}>
              Aplicar folgas
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}

function FragmentoGrupo({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function ListaAlertas({ alertas }: { alertas: Alerta[] }) {
  if (alertas.length === 0) return null;
  return (
    <ul className="mt-3 grid gap-2 lg:grid-cols-2">
      {alertas.map((a) => (
        <li key={a.titulo} className={cn("rounded-md border border-l-4 bg-card px-3 py-2", NIVEL[a.nivel])}>
          <p className="text-sm font-medium">{a.titulo}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{a.detalhe}</p>
        </li>
      ))}
    </ul>
  );
}
