import { z } from "zod";

/** Reference itineraries spec Q9: distinct months 1–12, kept sorted. Standalone so any contract can import it without a cycle. */
export const bestMonthsSchema = z.array(z.number().int().min(1, "Tháng phải từ 1 đến 12.").max(12, "Tháng phải từ 1 đến 12."))
  .max(12).refine(months => new Set(months).size === months.length, "Tháng bị lặp.")
  .transform(months => [...months].sort((a, b) => a - b));
