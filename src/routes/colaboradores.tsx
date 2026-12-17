import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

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
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  fmtHoras,
  JORNADA_DIARIA_MIN,
  turnoMinutos,
  turnoSchema,
  type Colaborador,
  type Horarios,
  type TipoDia,
  type Turno,
} from "@/lib/escala";
import {
  coberturaQuery,
  colaboradoresQuery,
  definirFolguista,
  moverParaGrupo,
  removerColaborador,
  renomearGrupo,
  salvarCobertura,
  salvarColaborador,
} from "@/lib/escala-data";
import { cn } from "@/lib/utils";

const descricao =
  "Cadastro de colaboradores da escala: função, matrícula, horários de dia útil, sábado e domingo, e cobertura mínima por função.";

export const Route = createFileRoute("/colaboradores")({
  ssr: false,
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(colaboradoresQuery),
      context.queryClient.ensureQueryData(coberturaQuery),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Colaboradores · Escalas 5x2 Sancetur" },
      { name: "description", content: descricao },
      { property: "og:title", content: "Colaboradores · Escalas 5x2 Sancetur" },
      { property: "og:description", content: descricao },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ColaboradoresPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const TIPOS: { tipo: TipoDia; titulo: string }[] = [
  { tipo: "util", titulo: "Dia útil" },
  { tipo: "sabado", titulo: "Sábado" },
  { tipo: "domingo", titulo: "Domingo" },
];
const CAMPOS: { campo: keyof Turno; rotulo: string }[] = [
  { campo: "inicio", rotulo: "Início" },
  { campo: "ref_inicio", rotulo: "Início do intervalo" },
  { campo: "ref_fim", rotulo: "Fim do intervalo" },
  { campo: "termino", rotulo: "Término" },
];
const VAZIO: Turno = { inicio: "", ref_inicio: "", ref_fim: "", termino: "" };

type Form = {
  id: string | null;
  name: string;
  registration: string;
  job_function: string;
  grupo: string;
  turnos: Record<TipoDia, Turno>;
};

const dadosSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(120, "Nome muito longo."),
  registration: z.string().trim().min(1, "Informe a matrícula.").max(30, "Matrícula muito longa."),
  job_function: z.string().trim().min(1, "Informe a função.").max(80, "Função muito longa."),
  grupo: z.string().trim().max(80, "Grupo muito longo."),
});

function formDe(c: Colaborador | null): Form {
  return {
    id: c?.id ?? null,
    name: c?.name ?? "",
    registration: c?.registration ?? "",
    job_function: c?.job_function ?? "",
    grupo: c && c.grupo !== c.job_function ? c.grupo : "",
    turnos: {
      util: c?.schedule.util ?? VAZIO,
      sabado: c?.schedule.sabado ?? VAZIO,
      domingo: c?.schedule.domingo ?? VAZIO,
    },
  };
}

function validar(f: Form): { erro: string } | { dados: z.infer<typeof dadosSchema>; schedule: Horarios } {
  const dados = dadosSchema.safeParse(f);
  if (!dados.success) return { erro: dados.error.issues[0]?.message ?? "Confira os dados." };
  const schedule: Horarios = { util: null, sabado: null, domingo: null };
  for (const { tipo, titulo } of TIPOS) {
    const t = f.turnos[tipo];
    if (Object.values(t).every((v) => v === "")) continue;
    const r = turnoSchema.safeParse(t);
    if (!r.success) return { erro: `Preencha os quatro horários de ${titulo.toLowerCase()} ou deixe todos em branco.` };
    schedule[tipo] = r.data;
  }
  return { dados: dados.data, schedule };
}

const NOVO_GRUPO = "__novo__";
const nomeGrupoSchema = z.string().trim().min(1, "Informe o nome do grupo.").max(80, "Nome muito longo.");

type DialogoGrupo =
  | { modo: "novo"; id: string; job_function: string; pessoa: string; texto: string }
  | { modo: "renomear"; grupo: string; texto: string };

const faixa = (t: Turno | null) => (t ? `${t.inicio}–${t.termino}` : "—");

function ColaboradoresPage() {
  const { data: colaboradores } = useSuspenseQuery(colaboradoresQuery);
  const { data: cobertura } = useSuspenseQuery(coberturaQuery);
  const qc = useQueryClient();
  const [form, setForm] = useState<Form | null>(null);
  const [dlgGrupo, setDlgGrupo] = useState<DialogoGrupo | null>(null);
  const funcoes = [...new Set(colaboradores.map((c) => c.job_function))].sort();
  const grupos = [...new Set(colaboradores.map((c) => c.grupo))].sort();

  const atualizar = () => {
    void qc.invalidateQueries({ queryKey: colaboradoresQuery.queryKey });
    void qc.invalidateQueries({ queryKey: coberturaQuery.queryKey });
    void qc.invalidateQueries({ queryKey: ["marcacoes"] });
  };

  const salvar = useMutation({
    mutationFn: async (f: Form) => {
      const v = validar(f);
      if ("erro" in v) throw new Error(v.erro);
      await salvarColaborador(f.id, {
        name: v.dados.name.toUpperCase(),
        registration: v.dados.registration,
        job_function: v.dados.job_function.toUpperCase(),
        coverage_group:
          v.dados.grupo === "" || v.dados.grupo.toUpperCase() === v.dados.job_function.toUpperCase()
            ? null
            : v.dados.grupo.toUpperCase(),
        schedule: v.schedule,
      });
    },
    onSuccess: () => {
      toast.success("Colaborador salvo.");
      setForm(null);
      atualizar();
    },
    onError: (e: unknown) => {
      const codigo = typeof e === "object" && e !== null && "code" in e ? e.code : null;
      if (codigo === "23505") toast.error("Já existe um colaborador com esta matrícula.");
      else if (e instanceof Error && codigo === null) toast.error(e.message);
      else toast.error("Não foi possível salvar. Tente de novo.");
    },
  });

  const mover = useMutation({
    mutationFn: (v: { id: string; job_function: string; grupo: string }) =>
      moverParaGrupo(v.id, v.job_function, v.grupo),
    onSuccess: (_d, v) => {
      toast.success(`Movido para ${v.grupo}.`);
      setDlgGrupo(null);
      atualizar();
    },
    onError: () => toast.error("Não foi possível mudar o grupo. Tente de novo."),
  });

  const folguista = useMutation({
    mutationFn: (v: { id: string; valor: boolean }) => definirFolguista(v.id, v.valor),
    onSuccess: (_d, v) => {
      toast.success(v.valor ? "Marcado como folguista." : "Deixou de ser folguista.");
      atualizar();
    },
    onError: () => toast.error("Não foi possível salvar. Tente de novo."),
  });

  const renomear = useMutation({
    mutationFn: (v: { antigo: string; novo: string }) => renomearGrupo(v.antigo, v.novo, cobertura[v.antigo] ?? 1),
    onSuccess: () => {
      toast.success("Grupo renomeado.");
      setDlgGrupo(null);
      atualizar();
    },
    onError: () => toast.error("Não foi possível renomear o grupo. Tente de novo."),
  });

  function confirmarGrupo(d: DialogoGrupo) {
    const r = nomeGrupoSchema.safeParse(d.texto);
    if (!r.success) {
      toast.error(r.error.issues[0]?.message ?? "Confira o nome.");
      return;
    }
    const nome = r.data.toUpperCase();
    if (d.modo === "novo") mover.mutate({ id: d.id, job_function: d.job_function, grupo: nome });
    else if (nome === d.grupo) setDlgGrupo(null);
    else renomear.mutate({ antigo: d.grupo, novo: nome });
  }

  const remover = useMutation({
    mutationFn: removerColaborador,
    onSuccess: () => {
      toast.success("Colaborador removido.");
      setForm(null);
      atualizar();
    },
    onError: () => toast.error("Não foi possível remover. Tente de novo."),
  });

  const mudarCobertura = useMutation({
    mutationFn: (v: { funcao: string; min: number }) => salvarCobertura(v.funcao, v.min),
    onSuccess: () => {
      toast.success("Cobertura mínima atualizada.");
      atualizar();
    },
    onError: () => toast.error("Não foi possível salvar a cobertura. Tente de novo."),
  });

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            {colaboradores.length} na escala · jornada de referência {fmtHoras(JORNADA_DIARIA_MIN)}
          </p>
          <h1 className="mt-1 font-mono text-xl font-semibold tracking-tight sm:text-2xl">Colaboradores</h1>
        </div>
        <Button onClick={() => setForm(formDe(null))}>
          <Plus /> Novo colaborador
        </Button>
      </div>

      <div className="mt-5 overflow-x-auto rounded-md border bg-card">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b bg-secondary text-left text-xs">
              {["Nome", "Matrícula", "Função", "Grupo na escala", "Folguista", "Dia útil", "Sábado", "Domingo", "C.H. dia", "Extra", ""].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {colaboradores.map((c) => {
              const ch = c.schedule.util ? turnoMinutos(c.schedule.util).trabalho : null;
              const extra = ch === null ? null : ch - JORNADA_DIARIA_MIN;
              return (
                <tr key={c.id} className="border-b last:border-b-0 hover:bg-accent/40">
                  <td className="px-3 py-2 font-medium">{c.name}</td>
                  <td className="px-3 py-2 font-mono text-xs">{c.registration}</td>
                  <td className="px-3 py-2 text-xs">
                    {c.job_function}
                  </td>
                  <td className="px-3 py-1">
                    <Select
                      value={c.grupo}
                      onValueChange={(v) => {
                        if (v === NOVO_GRUPO) {
                          setDlgGrupo({ modo: "novo", id: c.id, job_function: c.job_function, pessoa: c.name, texto: "" });
                        } else if (v !== c.grupo) {
                          mover.mutate({ id: c.id, job_function: c.job_function, grupo: v });
                        }
                      }}
                    >
                      <SelectTrigger className="h-8 w-64 text-xs" aria-label={`Grupo de ${c.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[...new Set([...grupos, c.job_function])].sort().map((g) => (
                          <SelectItem key={g} value={g} className="text-xs">
                            {g}
                          </SelectItem>
                        ))}
                        <SelectItem value={NOVO_GRUPO} className="text-xs font-medium">
                          Novo grupo…
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="px-3 py-2 text-center">
                    <Checkbox
                      checked={c.folguista}
                      aria-label={`${c.name} é folguista`}
                      onCheckedChange={(v) => folguista.mutate({ id: c.id, valor: v === true })}
                    />
                  </td>
                  {TIPOS.map(({ tipo }) => (
                    <td key={tipo} className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                      {faixa(c.schedule[tipo])}
                    </td>
                  ))}
                  <td className="px-3 py-2 font-mono text-xs">{ch === null ? "—" : fmtHoras(ch)}</td>
                  <td
                    className={cn("px-3 py-2 font-mono text-xs", extra !== null && extra > 0 && "font-semibold text-destructive")}
                  >
                    {extra === null ? "—" : extra === 0 ? "0h00" : `${extra > 0 ? "+" : ""}${fmtHoras(extra)}`}
                  </td>
                  <td className="px-3 py-1 text-right">
                    <Button variant="ghost" size="sm" onClick={() => setForm(formDe(c))} aria-label={`Editar ${c.name}`}>
                      <Pencil /> Editar
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="mt-8">
        <h2 className="text-base font-semibold">Cobertura mínima por grupo</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Quantas pessoas precisam estar trabalhando por dia. A sugestão de folgas e os alertas usam estes números. Para
          mudar alguém de grupo, use a coluna "Grupo na escala" da tabela acima. Quem está marcado como folguista assume,
          em cada dia, a jornada da pessoa do grupo que está de folga, férias ou atestado.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {grupos.map((f) => (
            <div key={f} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md border bg-card px-3 py-2">
              <Label htmlFor={`cob-${f}`} className="min-w-0 truncate text-xs font-medium" title={f}>
                {f}
                <span className="ml-1 font-normal text-muted-foreground">
                  ({colaboradores.filter((c) => c.grupo === f).length})
                </span>
              </Label>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Renomear grupo ${f}`}
                onClick={() => setDlgGrupo({ modo: "renomear", grupo: f, texto: f })}
              >
                <Pencil />
              </Button>
              <Input
                id={`cob-${f}`}
                key={cobertura[f] ?? 1}
                type="number"
                min={0}
                max={99}
                defaultValue={cobertura[f] ?? 1}
                className="h-8 w-16 text-right font-mono"
                onBlur={(e) => {
                  const min = Math.max(0, Math.min(99, Math.trunc(Number(e.target.value))));
                  if (Number.isFinite(min) && min !== (cobertura[f] ?? 1)) mudarCobertura.mutate({ funcao: f, min });
                }}
              />
            </div>
          ))}
        </div>
      </section>

      <Dialog open={dlgGrupo !== null} onOpenChange={(aberto) => !aberto && setDlgGrupo(null)}>
        <DialogContent className="sm:max-w-md">
          {dlgGrupo && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                confirmarGrupo(dlgGrupo);
              }}
            >
              <DialogHeader>
                <DialogTitle>{dlgGrupo.modo === "novo" ? "Novo grupo" : "Renomear grupo"}</DialogTitle>
                <DialogDescription>
                  {dlgGrupo.modo === "novo"
                    ? `${dlgGrupo.pessoa} será colocado neste grupo. O cargo não muda.`
                    : `Todas as pessoas de ${dlgGrupo.grupo} passam para o novo nome.`}
                </DialogDescription>
              </DialogHeader>
              <div className="mt-4">
                <Label htmlFor="nome-grupo">Nome do grupo</Label>
                <Input
                  id="nome-grupo"
                  autoFocus
                  maxLength={80}
                  value={dlgGrupo.texto}
                  onChange={(e) => setDlgGrupo({ ...dlgGrupo, texto: e.target.value })}
                />
              </div>
              <DialogFooter className="mt-6">
                <Button type="button" variant="outline" onClick={() => setDlgGrupo(null)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={mover.isPending || renomear.isPending}>
                  Salvar
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={form !== null} onOpenChange={(aberto) => !aberto && setForm(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          {form && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                salvar.mutate(form);
              }}
            >
              <DialogHeader>
                <DialogTitle>{form.id ? "Editar colaborador" : "Novo colaborador"}</DialogTitle>
                <DialogDescription>
                  Deixe sábado ou domingo em branco para quem não trabalha nesses dias: eles viram folga fixa na sugestão.
                </DialogDescription>
              </DialogHeader>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor="nome">Nome</Label>
                  <Input id="nome" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="matricula">Matrícula</Label>
                  <Input
                    id="matricula"
                    maxLength={30}
                    value={form.registration}
                    onChange={(e) => setForm({ ...form, registration: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="funcao">Função</Label>
                  <Input
                    id="funcao"
                    list="funcoes"
                    maxLength={80}
                    value={form.job_function}
                    onChange={(e) => setForm({ ...form, job_function: e.target.value })}
                  />
                  <datalist id="funcoes">
                    {funcoes.map((f) => (
                      <option key={f} value={f} />
                    ))}
                  </datalist>
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="grupo">Grupo na escala</Label>
                  <Input
                    id="grupo"
                    list="grupos"
                    maxLength={80}
                    placeholder="Em branco: fica no grupo da própria função"
                    value={form.grupo}
                    onChange={(e) => setForm({ ...form, grupo: e.target.value })}
                  />
                  <datalist id="grupos">
                    {grupos.map((g) => (
                      <option key={g} value={g} />
                    ))}
                  </datalist>
                </div>
              </div>
              {TIPOS.map(({ tipo, titulo }) => (
                <fieldset key={tipo} className="mt-4 rounded-md border p-3">
                  <legend className="px-1 text-sm font-medium">{titulo}</legend>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {CAMPOS.map(({ campo, rotulo }) => (
                      <div key={campo}>
                        <Label htmlFor={`${tipo}-${campo}`} className="text-xs">
                          {rotulo}
                        </Label>
                        <Input
                          id={`${tipo}-${campo}`}
                          type="time"
                          className="font-mono"
                          value={form.turnos[tipo][campo]}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              turnos: { ...form.turnos, [tipo]: { ...form.turnos[tipo], [campo]: e.target.value } },
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </fieldset>
              ))}
              <DialogFooter className="mt-6 sm:justify-between">
                {form.id ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button type="button" variant="ghost" className="text-destructive">
                        Remover colaborador
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remover {form.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                          O colaborador e todas as suas folgas, férias e atestados serão apagados. Não dá para desfazer.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={() => form.id && remover.mutate(form.id)}>Remover</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => setForm(null)}>
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={salvar.isPending}>
                    Salvar
                  </Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
