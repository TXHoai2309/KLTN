/** S11 wording, shared by the saved-trip assistant and the planning chat. */
export function preSunriseSafetyText(input: { legLabel: string; departureTime: string; sunriseTime: string; transport: "MOTORCYCLE" | "CAR" }): string {
  const vehicleNote = input.transport === "MOTORCYCLE"
    ? "đặc biệt nguy hiểm khi đi xe máy trên đường đèo"
    : "cần thận trọng khi lái xe qua đèo dốc";
  return `Lưu ý an toàn (${input.legLabel}): xuất phát lúc ${input.departureTime} là trước bình minh (~${input.sunriseTime}), trời còn tối, đường đèo dễ có sương mù và tầm nhìn hạn chế — ${vehicleNote}.`;
}
