// answered：回答した、clarified：聞き返した、no_answer：回答できなかった、budget：利用料の上限で生成AIを使わなかった、error：エラー
export const OUTCOMES = ["answered", "clarified", "no_answer", "budget", "error"] as const;
export type Outcome = (typeof OUTCOMES)[number];
