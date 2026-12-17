// Leitura e gravação da escala no Lovable Cloud, pelo navegador (rotas com ssr: false).
import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { cicloDias, normalizarHorarios, type Colaborador, type Horarios, type MarkKind } from "@/lib/escala";

export type Marcacao = { employee_id: string; day: string; kind: MarkKind };

export const colaboradoresQuery = queryOptions({
  queryKey: ["colaboradores"],
  queryFn: async (): Promise<Colaborador[]> => {
    const { data, error } = await supabase
      .from("employees")
      .select("id, name, registration, job_function, coverage_group, is_folguista, schedule")
      .eq("active", true)
      .order("sort_order")
      .order("name");
    if (error) throw error;
    return data.map((r) => ({
      id: r.id,
      name: r.name,
      registration: r.registration,
      job_function: r.job_function,
      grupo: r.coverage_group ?? r.job_function,
      folguista: r.is_folguista,
      schedule: normalizarHorarios(r.schedule),
    }));
  },
});

export const marcacoesQuery = (ciclo: string) =>
  queryOptions({
    queryKey: ["marcacoes", ciclo],
    queryFn: async (): Promise<Marcacao[]> => {
      const dias = cicloDias(ciclo);
      const { data, error } = await supabase
        .from("day_marks")
        .select("employee_id, day, kind")
        .gte("day", dias[0] ?? "")
        .lte("day", dias.at(-1) ?? "")
        .order("day")
        .order("employee_id");
      if (error) throw error;
      return data.map((r) => ({ ...r, kind: r.kind as MarkKind }));
    },
  });

export const coberturaQuery = queryOptions({
  queryKey: ["cobertura"],
  queryFn: async (): Promise<Record<string, number>> => {
    const { data, error } = await supabase.from("function_settings").select("job_function, min_per_day");
    if (error) throw error;
    return Object.fromEntries(data.map((r) => [r.job_function, r.min_per_day]));
  },
});

export async function salvarMarcacao(m: Marcacao, remover: boolean) {
  const { error } = remover
    ? await supabase.from("day_marks").delete().eq("employee_id", m.employee_id).eq("day", m.day)
    : await supabase.from("day_marks").upsert(m, { onConflict: "employee_id,day" });
  if (error) throw error;
}

/** Troca todas as folgas do ciclo; férias e atestados ficam como estão. */
export async function substituirFolgas(ciclo: string, folgas: Marcacao[]) {
  const dias = cicloDias(ciclo);
  const del = await supabase
    .from("day_marks")
    .delete()
    .eq("kind", "folga")
    .gte("day", dias[0] ?? "")
    .lte("day", dias.at(-1) ?? "");
  if (del.error) throw del.error;
  if (folgas.length === 0) return;
  const ins = await supabase.from("day_marks").upsert(folgas, { onConflict: "employee_id,day" });
  if (ins.error) throw ins.error;
}

export type ColaboradorInput = {
  name: string;
  registration: string;
  job_function: string;
  /** null = conta na cobertura da própria função */
  coverage_group: string | null;
  schedule: Horarios;
};

export async function salvarColaborador(id: string | null, input: ColaboradorInput) {
  const { error } = id
    ? await supabase.from("employees").update(input).eq("id", id)
    : await supabase.from("employees").insert({ ...input, sort_order: 999 });
  if (error) throw error;
  const cob = await supabase
    .from("function_settings")
    .upsert({ job_function: input.coverage_group ?? input.job_function, min_per_day: 1 }, { onConflict: "job_function", ignoreDuplicates: true });
  if (cob.error) throw cob.error;
}

export async function removerColaborador(id: string) {
  const { error } = await supabase.from("employees").delete().eq("id", id);
  if (error) throw error;
}

export async function salvarCobertura(job_function: string, min_per_day: number) {
  const { error } = await supabase
    .from("function_settings")
    .upsert({ job_function, min_per_day }, { onConflict: "job_function" });
  if (error) throw error;
}

/** Coloca o colaborador em qualquer grupo da escala; o cargo não muda. */
export async function moverParaGrupo(id: string, job_function: string, grupo: string) {
  const { error } = await supabase
    .from("employees")
    .update({ coverage_group: grupo === job_function ? null : grupo })
    .eq("id", id);
  if (error) throw error;
  const cob = await supabase
    .from("function_settings")
    .upsert({ job_function: grupo, min_per_day: 1 }, { onConflict: "job_function", ignoreDuplicates: true });
  if (cob.error) throw cob.error;
}

/** Renomeia um grupo: todos os seus membros e o mínimo por dia passam para o novo nome. */
export async function renomearGrupo(antigo: string, novo: string, min_per_day: number) {
  const a = await supabase.from("employees").update({ coverage_group: novo }).eq("coverage_group", antigo);
  if (a.error) throw a.error;
  const b = await supabase
    .from("employees")
    .update({ coverage_group: novo })
    .is("coverage_group", null)
    .eq("job_function", antigo);
  if (b.error) throw b.error;
  const cob = await supabase
    .from("function_settings")
    .upsert({ job_function: novo, min_per_day }, { onConflict: "job_function", ignoreDuplicates: true });
  if (cob.error) throw cob.error;
}

export async function definirFolguista(id: string, is_folguista: boolean) {
  const { error } = await supabase.from("employees").update({ is_folguista }).eq("id", id);
  if (error) throw error;
}
