export function OrderNumber({ value, className }: { value: string; className?: string }) {
  return <span className={className}><span className="sr-only">#</span>{value}</span>;
}
