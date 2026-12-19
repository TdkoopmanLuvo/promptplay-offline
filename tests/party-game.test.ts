import { describe, expect, it } from "vitest";
import { advance, challengeCode, parseChallenge, remix, CARDS, CHRISTMAS_CARDS, currentCard, namesFromInput, newGame, playerIndex, restoreGame, ROUND_COUNT } from "@/party/game";

describe("complete party game round", () => {
  it("gives each player a turn, uses unique cards, scores, and ends after ten rounds", () => {
    let game = newGame(["Tom", "Alex", "Sam"], "mix", 42, 1000);
    expect(new Set(game.cards).size).toBe(ROUND_COUNT);
    for (let i = 0; i < ROUND_COUNT; i++) {
      expect(currentCard(game)).not.toBeNull();
      expect(playerIndex(game)).toBe(i % 3);
      game = advance(game, i % 2 === 0);
    }
    expect(game.points).toEqual([2, 1, 2]);
    expect(currentCard(game)).toBeNull();
    expect(advance(game, true)).toBe(game);
  });
  it("makes conversation mode only conversation cards and restores in-progress state", () => {
    let game = newGame(["Tom", "Alex"], "talk", 73, 1000, true);
    expect(game.toast).toBe(true);
    expect(game.cards.every(id => CARDS.find(card => card.id === id)?.kind === "Gesprek")).toBe(true);
    game = advance(game, true);
    expect(restoreGame(JSON.stringify(game))).toEqual(game);
    expect(restoreGame(JSON.stringify({...game, cards: Array(10).fill("talk1")}))).toBeNull();
    expect(restoreGame("broken")).toBeNull();
  });
  it("requires two to eight distinct short names", () => {
    expect(namesFromInput(" Tom \nAlex" )).toEqual(["Tom", "Alex"]);
    expect(() => namesFromInput("Tom\ntom")).toThrow();
    expect(() => namesFromInput("Tom")).toThrow();
    expect(() => namesFromInput(Array(9).fill("x").map((x,i)=>x+i).join("\n"))).toThrow();
  });
});

describe("group remix chain", () => {
  it("shares only rules and deck, then lets another group remix again", () => {
    let first = newGame(["Alice", "Bob"], "mix", 123, 1000);
    for (let i=0;i<ROUND_COUNT;i++) first=advance(first,true);
    const link=challengeCode(remix(first,"fast"));
    expect(link).not.toMatch(/Alice|Bob|punten/i);
    const challenge=parseChallenge(link)!;
    expect(challenge).toEqual({seed:123,mode:"mix",rules:["fast"],generation:1});
    let second=newGame(["Claire","Daan"],challenge.mode,challenge.seed,2000,false,challenge.rules,challenge.generation);
    expect(second.cards).toEqual(first.cards);
    expect(currentCard(second)?.seconds).toBe(20);
    for (let i=0;i<ROUND_COUNT;i++) second=advance(second,true);
    const thirdChallenge=parseChallenge(challengeCode(remix(second,"double")))!;
    expect(thirdChallenge).toEqual({seed:123,mode:"mix",rules:["fast","double"],generation:2});
    const third=newGame(["Eef","Finn"],thirdChallenge.mode,thirdChallenge.seed,3000,false,thirdChallenge.rules,thirdChallenge.generation);
    expect(advance(third,true).points).toEqual([2,0]);
  });
  it("reverses turns, can toggle a rule off, and rejects malformed links", () => {
    let game=newGame(["A","B","C"],"talk",1,1000,false,["reverse"],1);
    expect(playerIndex(game)).toBe(2);
    game=advance(game,true);
    expect(playerIndex(game)).toBe(1);
    for(let i=1;i<ROUND_COUNT;i++) game=advance(game,false);
    expect(remix(game,"reverse").rules).toEqual([]);
    for(const code of ["abc","ffffffff.m.ff.1","00000001.m.0.0","00000001.m.x.1","00000001.m.fd.10000"]) expect(parseChallenge(code)).toBeNull();
    expect(restoreGame(JSON.stringify({...game,rules:["wrong"]}))).toBeNull();
  });
});

describe("Christmas game option",()=>{
  it("uses only unique Christmas cards for both play modes",()=>{
    expect(CHRISTMAS_CARDS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(CHRISTMAS_CARDS.map(c=>c.id)).size).toBe(CHRISTMAS_CARDS.length);
    for(const mode of ["mix","talk"] as const) {
      const game=newGame(["A","B"],mode,42,1000,false,[],0,"christmas");
      expect(game.cards).toHaveLength(ROUND_COUNT);
      expect(game.cards.every(id=>CHRISTMAS_CARDS.some(card=>card.id===id && (mode==="mix" || card.kind==="Gesprek")))).toBe(true);
      expect(restoreGame(JSON.stringify(game))).toEqual(game);
    }
  });
  it("keeps theme across two shared groups while old links stay classic",()=>{
    let game=newGame(["A","B"],"mix",255,1000,false,[],0,"christmas");
    for(let i=0;i<ROUND_COUNT;i++) game=advance(game,true);
    const code=challengeCode(remix(game,"fast"));
    expect(code).toBe("000000ff.m.f.1.x");
    const challenge=parseChallenge(code)!;
    const second=newGame(["C","D"],challenge.mode,challenge.seed,2000,false,challenge.rules,challenge.generation,challenge.theme);
    expect(second.cards).toEqual(game.cards);
    expect(second.theme).toBe("christmas");
    expect(parseChallenge("000000ff.m.f.1")).toEqual({seed:255,mode:"mix",rules:["fast"],generation:1});
    expect(parseChallenge("000000ff.m.f.1.y")).toBeNull();
    expect(restoreGame(JSON.stringify({...second,theme:"evil"}))).toBeNull();
  });
});
