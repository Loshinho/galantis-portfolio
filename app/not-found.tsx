import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-black text-white p-6">
      <h2 className="text-[32px] sm:text-[40px] leading-tight font-normal uppercase tracking-[0.12em] mb-4 text-center">Página não encontrada</h2>
      <p className="text-white/60 text-center mb-8 max-w-md">
        A página que você está procurando não existe ou foi movida.
      </p>
      <Link
        href="/"
        className="h-12 px-6 rounded-full bg-white text-black hover:bg-white/90 text-[11px] sm:text-[12px] font-medium uppercase tracking-[0.2em] flex items-center justify-center transition-all cursor-pointer"
      >
        Voltar para a página inicial
      </Link>
    </div>
  );
}