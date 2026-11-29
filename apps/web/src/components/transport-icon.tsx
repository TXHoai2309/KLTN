import { CarFront, Motorbike, type LucideProps } from "lucide-react";

export function TransportIcon({ transport, ...props }: LucideProps & { transport: string }) {
  const Icon = transport === "MOTORCYCLE" ? Motorbike : CarFront;
  return <Icon aria-hidden="true" {...props} />;
}
