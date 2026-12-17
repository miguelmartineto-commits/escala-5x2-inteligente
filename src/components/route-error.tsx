import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  console.error(error);
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-lg font-semibold">Não foi possível carregar os dados</h1>
      <p className="mt-2 text-sm text-muted-foreground">Confira sua conexão e tente de novo.</p>
      <Button
        className="mt-6"
        onClick={() => {
          router.invalidate();
          reset();
        }}
      >
        Tentar de novo
      </Button>
    </div>
  );
}

export function RouteNotFound() {
  return <div className="px-4 py-24 text-center text-sm text-muted-foreground">Nada encontrado aqui.</div>;
}
