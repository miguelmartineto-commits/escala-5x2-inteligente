import { Link } from "@tanstack/react-router";

const link =
  "rounded-sm px-3 py-1.5 text-sm font-medium text-primary-foreground/70 transition-colors hover:text-primary-foreground";
const ativo = { className: `${link} bg-primary-foreground/15 !text-primary-foreground` };

export function AppHeader() {
  return (
    <header className="bg-primary text-primary-foreground print:hidden">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-baseline gap-3">
          <span className="font-mono text-lg font-semibold tracking-tight">ESCALAS 5x2</span>
          <span className="hidden text-xs uppercase tracking-widest text-primary-foreground/60 sm:inline">
            Sancetur · SOU Salto
          </span>
        </Link>
        <nav className="flex gap-1">
          <Link to="/" className={link} activeProps={ativo} activeOptions={{ exact: true, includeSearch: false }}>
            Escala
          </Link>
          <Link to="/colaboradores" className={link} activeProps={ativo}>
            Colaboradores
          </Link>
        </nav>
      </div>
    </header>
  );
}
