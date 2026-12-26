/** Decorative: the name always stands next to it. */
export const Logo = ({ className = "size-6" }: { className?: string }) => (
  <img src="/logo.svg" alt="" className={`inline-block ${className}`} />
);
