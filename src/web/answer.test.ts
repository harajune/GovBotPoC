import { describe, expect, it } from "vitest";
import type { AskEvent } from "../shared/ask";
import { addTurn, applyEvent, emptyAnswer } from "./answer";

const text = (t: string): AskEvent => ({ event: "text", data: { text: t } });
const cite = (sourceId: string): AskEvent => ({ event: "citation", data: { sourceId, citedText: "" } });
const done: AskEvent = { event: "done", data: { sources: [] } };
const run = (...events: AskEvent[]) => events.reduce(applyEvent, emptyAnswer);

describe("引用の印", () => {
  it("文の終わりで引用されたら、句点の後ろに付ける", () => {
    expect(run(text("届出をします。"), cite("faq:A-1"), text("次の文です。"), done).text).toBe("届出をします。［1］次の文です。");
  });

  it("文の途中で引用されたら、その文の終わりにまとめて付ける", () => {
    expect(run(text("有効期限が満了し"), cite("faq:A-1"), text("ています。次の文"), cite("page:p1"), text("です。"), done).text).toBe("有効期限が満了しています。［1］次の文です。［2］");
  });

  it("箇条書きの行で引用されたら、改行の前に付ける", () => {
    expect(run(text("- 届出をする\n"), cite("faq:A-1"), text("- 手帳を受け取る"), cite("faq:A-2"), text("\n"), done).text).toBe("- 届出をする［1］\n- 手帳を受け取る［2］\n");
  });

  it("番号は出典を初めて引用した順に付け、同じ文で同じ出典を重ねて付けない", () => {
    const answer = run(text("一つ目です。"), cite("faq:A-2"), cite("faq:A-1"), cite("faq:A-2"), text("二つ目です。"), cite("faq:A-1"), done);
    expect(answer.text).toBe("一つ目です。［1］［2］二つ目です。［2］");
    expect(answer.cited).toEqual(["faq:A-2", "faq:A-1"]);
  });

  it("文の終わりが来ないまま回答が終わったら、最後に付ける", () => {
    expect(run(text("届出をします"), cite("faq:A-1"), done).text).toBe("届出をします［1］");
  });
});

describe("回答の状態", () => {
  it("回答できないときは、それまでの回答の文を表示しない", () => {
    const answer = run(text("途中まで"), { event: "no_answer", data: { reason: "model" } }, done);
    expect(answer).toMatchObject({ text: "", noAnswer: true, done: true });
  });

  it("生成AIを使えなかったときは、それまでの回答の文を表示しない", () => {
    const answer = run(text("途中まで"), { event: "fallback", data: { reason: "error" } }, done);
    expect(answer).toMatchObject({ text: "", fallback: "error" });
  });
});

describe("会話の履歴", () => {
  const turn = (n: number) => ({ question: `質問${n}`, answer: `回答${n}` });

  it("回答した往復を、引用の印を除いた回答の文で足す", () => {
    const answer = run(text("届出をします。"), cite("faq:A-1"), text("手帳をもらいます。"), cite("faq:A-2"), done);

    expect(addTurn([turn(1)], "妊娠したら？", answer)).toEqual([turn(1), { question: "妊娠したら？", answer: "届出をします。手帳をもらいます。" }]);
  });

  it.each([
    ["聞き返し", run(text("確認します。"), { event: "clarify", data: { question: "どちらですか", options: ["A", "B"] } }, done)],
    ["回答できなかった往復", run(text("途中まで"), { event: "no_answer", data: { reason: "model" } }, done)],
    ["生成AIを使えなかった往復", run({ event: "fallback", data: { reason: "budget" } }, done)],
  ])("%sは足さない", (_, answer) => {
    expect(addTurn([turn(1)], "質問", answer)).toEqual([turn(1)]);
  });

  it("直近の5往復だけを残す", () => {
    const history = [1, 2, 3, 4, 5].map(turn);

    expect(addTurn(history, "質問6", run(text("回答6"), done))).toEqual([2, 3, 4, 5, 6].map(turn));
  });

  it("回答の文は2,000文字までにする", () => {
    const [added] = addTurn([], "質問", run(text("あ".repeat(2001)), done));

    expect(added.answer).toBe("あ".repeat(2000));
  });
});
