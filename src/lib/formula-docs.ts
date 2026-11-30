import {m} from "@/paraglide/messages";
/**
 * WOW's puzzle formulas, described for people: the one list behind the built-in sheet's Puzzle
 * tools dialog and the docs' formula reference, so the two always agree. Each example is
 * self-contained (no cell references), so it works wherever it's inserted.
 */

export type FormulaDoc = {
  name: string;
  /** How it's called, optional arguments in brackets. */
  signature: string;
  /** What it does (one or two sentences). */
  what: string;
  example: string;
  /** What the example gives. */
  gives: string;
  /** More detail for the reference: argument meanings, edge cases. */
  details?: string[];
};

export const PUZZLE_FORMULA_GROUPS: {title: string; formulas: FormulaDoc[]}[] = [
  {
    get title() {
      return m.core_lib_formula_group_words();
    },
    formulas: [
      {
        name: "MATCHES",
        signature: "MATCHES(pattern, [how_many])",
        get what() {
          return m.core_lib_formula_matches_what();
        },
        example: '=MATCHES("C?OSS?ORD")',
        gives: "CROSSWORD",
        get details() {
          return [
            m.core_lib_formula_matches_details_1(),
            m.core_lib_formula_matches_details_2(),
            m.core_lib_formula_matches_details_3(),
          ];
        },
      },
      {
        name: "ANAGRAMS",
        signature: "ANAGRAMS(letters, [how_many])",
        get what() {
          return m.core_lib_formula_anagrams_what();
        },
        example: '=ANAGRAMS("SILENT")',
        gives: "ENLIST, INLETS, LISTEN…",
        get details() {
          return [m.core_lib_formula_anagrams_details_1(), m.core_lib_formula_anagrams_details_2()];
        },
      },
      {
        name: "ISWORD",
        signature: "ISWORD(text)",
        get what() {
          return m.core_lib_formula_isword_what();
        },
        example: '=ISWORD("ICE CREAM")',
        gives: "TRUE",
      },
    ],
  },
  {
    get title() {
      return m.core_lib_formula_group_ciphers();
    },
    formulas: [
      {
        name: "CAESAR",
        signature: "CAESAR(text, shift)",
        get what() {
          return m.core_lib_formula_caesar_what();
        },
        example: '=CAESAR("HAL", 1)',
        gives: "IBM",
        get details() {
          return [m.core_lib_formula_caesar_details_1()];
        },
      },
      {
        name: "CAESARALL",
        signature: "CAESARALL(text)",
        get what() {
          return m.core_lib_formula_caesarall_what();
        },
        example: '=CAESARALL("URYYB")',
        get gives() {
          return m.core_lib_formula_caesarall_gives();
        },
        get details() {
          return [m.core_lib_formula_caesarall_details_1()];
        },
      },
      {
        name: "A1Z26",
        signature: "A1Z26(text)",
        get what() {
          return m.core_lib_formula_a1z26_what();
        },
        example: '=A1Z26("8 9")',
        gives: "HI",
        get details() {
          return [m.core_lib_formula_a1z26_details_1()];
        },
      },
      {
        name: "MORSE",
        signature: "MORSE(text)",
        get what() {
          return m.core_lib_formula_morse_what();
        },
        example: '=MORSE("... --- ...")',
        gives: "SOS",
        get details() {
          return [m.core_lib_formula_morse_details_1(), m.core_lib_formula_morse_details_2()];
        },
      },
    ],
  },
  {
    get title() {
      return m.core_lib_formula_group_extraction();
    },
    formulas: [
      {
        name: "NTH",
        signature: "NTH(text, n)",
        get what() {
          return m.core_lib_formula_nth_what();
        },
        example: '=NTH("Puzzle hunt", 7)',
        gives: "h",
        get details() {
          return [m.core_lib_formula_nth_details_1(), m.core_lib_formula_nth_details_2()];
        },
      },
    ],
  },
];

/**
 * Google Sheets functions the built-in sheet adds (Univer, which it's built on, has most of the
 * rest), so formulas copied from Google Sheets work. Kept in step with google-functions.ts.
 */
export const GOOGLE_FORMULAS: {name: string; signature: string; what: string}[] = [
  {
    name: "ADD",
    signature: "ADD(a, b)",
    get what() {
      return m.core_lib_formula_add_what();
    },
  },
  {
    name: "DIVIDE",
    signature: "DIVIDE(a, b)",
    get what() {
      return m.core_lib_formula_divide_what();
    },
  },
  {
    name: "POW",
    signature: "POW(base, exponent)",
    get what() {
      return m.core_lib_formula_pow_what();
    },
  },
  {
    name: "EQ",
    signature: "EQ(a, b)",
    get what() {
      return m.core_lib_formula_eq_what();
    },
  },
  {
    name: "NE",
    signature: "NE(a, b)",
    get what() {
      return m.core_lib_formula_ne_what();
    },
  },
  {
    name: "GT",
    signature: "GT(a, b)",
    get what() {
      return m.core_lib_formula_gt_what();
    },
  },
  {
    name: "GTE",
    signature: "GTE(a, b)",
    get what() {
      return m.core_lib_formula_gte_what();
    },
  },
  {
    name: "LT",
    signature: "LT(a, b)",
    get what() {
      return m.core_lib_formula_lt_what();
    },
  },
  {
    name: "LTE",
    signature: "LTE(a, b)",
    get what() {
      return m.core_lib_formula_lte_what();
    },
  },
  {
    name: "UMINUS",
    signature: "UMINUS(value)",
    get what() {
      return m.core_lib_formula_uminus_what();
    },
  },
  {
    name: "UPLUS",
    signature: "UPLUS(value)",
    get what() {
      return m.core_lib_formula_uplus_what();
    },
  },
  {
    name: "UNARY_PERCENT",
    signature: "UNARY_PERCENT(value)",
    get what() {
      return m.core_lib_formula_unary_percent_what();
    },
  },
  {
    name: "ARRAYFORMULA",
    signature: "ARRAYFORMULA(formula)",
    get what() {
      return m.core_lib_formula_arrayformula_what();
    },
  },
  {
    name: "ISO.CEILING",
    signature: "ISO.CEILING(value, [significance])",
    get what() {
      return m.core_lib_formula_iso_ceiling_what();
    },
  },
  {
    name: "JOIN",
    signature: "JOIN(delimiter, values…)",
    get what() {
      return m.core_lib_formula_join_what();
    },
  },
  {
    name: "SPLIT",
    signature: "SPLIT(text, delimiter, [split_by_each], [remove_empty])",
    get what() {
      return m.core_lib_formula_split_what();
    },
  },
  {
    name: "COUNTUNIQUE",
    signature: "COUNTUNIQUE(values…)",
    get what() {
      return m.core_lib_formula_countunique_what();
    },
  },
  {
    name: "SORTN",
    signature: "SORTN(range, [n], [ties_mode], [sort_column, is_ascending]…)",
    get what() {
      return m.core_lib_formula_sortn_what();
    },
  },
  {
    name: "TO_TEXT",
    signature: "TO_TEXT(value)",
    get what() {
      return m.core_lib_formula_to_text_what();
    },
  },
  {
    name: "TO_PURE_NUMBER",
    signature: "TO_PURE_NUMBER(value)",
    get what() {
      return m.core_lib_formula_to_pure_number_what();
    },
  },
  {
    name: "TO_PERCENT",
    signature: "TO_PERCENT(value)",
    get what() {
      return m.core_lib_formula_to_percent_what();
    },
  },
  {
    name: "TO_DOLLARS",
    signature: "TO_DOLLARS(value)",
    get what() {
      return m.core_lib_formula_to_dollars_what();
    },
  },
];
