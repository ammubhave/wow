import {describe, expect, it} from "vite-plus/test";

import {m} from "@/paraglide/messages";

import {normalizeUserName, userNameProblem} from "./user-name";

describe("userNameProblem", () => {
  it("accepts ordinary names", () => {
    for (const name of ["Sam", "  Sam Lee ", "Eggö fan", "admins"]) {
      expect(userNameProblem(name)).toBeNull();
    }
  });
  it("refuses blank names", () => {
    for (const name of ["", "   ", "\t\n"]) {
      expect(userNameProblem(name)).toBe(m.pub_signup_name_required());
    }
  });
  it("refuses reserved names in any case, spacing or accent spelling", () => {
    for (const name of ["admin", " Admin ", "SimHunt", "Eggö", "EGGÖ", "Eggö"]) {
      expect(userNameProblem(name)).toBe(m.pub_signup_name_reserved());
    }
  });
});

describe("normalizeUserName", () => {
  it("trims spaces at either end only", () => {
    expect(normalizeUserName("  Sam  Lee ")).toBe("Sam  Lee");
  });
});
