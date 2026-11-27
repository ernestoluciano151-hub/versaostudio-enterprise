"use client";
// Hora de Luanda (WAT, UTC+1) na barra de topo. O servidor desenha a primeira e o browser actualiza-a;
// os minutos podem diferir entre os dois, daí o suppressHydrationWarning.
import { useEffect, useState } from "react";

const format = new Intl.DateTimeFormat("pt-AO", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Africa/Luanda" });

export function luandaTime(date: Date): string {
  return format.format(date);
}

export function LuandaClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time dateTime={now.toISOString()} suppressHydrationWarning>
      {luandaTime(now)}
    </time>
  );
}
