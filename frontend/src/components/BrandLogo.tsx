export function BrandLogo({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl bg-white! border border-[#D8C593] dark:border-[#9A761D]/60 shadow-xs overflow-hidden flex items-center justify-center shrink-0 ${
        compact ? 'w-11 h-9 p-0.5' : 'w-14 h-10 p-0.5'
      } ${className}`}
    >
      <img
        src="/francos-logo.png"
        alt="Franco's Cafeteria and Catering"
        className="w-full h-full object-contain"
      />
    </div>
  );
}
