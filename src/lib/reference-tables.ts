import {m} from "@/paraglide/messages";

/*
 * The reference tables on a puzzle page (the Reference drawer): the encodings and lists solvers
 * otherwise keep open in other tabs. Each table also copies as tab-separated text, which pastes
 * into a sheet as rows and columns.
 */

const LETTERS = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");

const NATO = [
  "Alfa",
  "Bravo",
  "Charlie",
  "Delta",
  "Echo",
  "Foxtrot",
  "Golf",
  "Hotel",
  "India",
  "Juliett",
  "Kilo",
  "Lima",
  "Mike",
  "November",
  "Oscar",
  "Papa",
  "Quebec",
  "Romeo",
  "Sierra",
  "Tango",
  "Uniform",
  "Victor",
  "Whiskey",
  "X-ray",
  "Yankee",
  "Zulu",
];

const MORSE: Record<string, string> = {
  A: ".-",
  B: "-...",
  C: "-.-.",
  D: "-..",
  E: ".",
  F: "..-.",
  G: "--.",
  H: "....",
  I: "..",
  J: ".---",
  K: "-.-",
  L: ".-..",
  M: "--",
  N: "-.",
  O: "---",
  P: ".--.",
  Q: "--.-",
  R: ".-.",
  S: "...",
  T: "-",
  U: "..-",
  V: "...-",
  W: ".--",
  X: "-..-",
  Y: "-.--",
  Z: "--..",
  "0": "-----",
  "1": ".----",
  "2": "..---",
  "3": "...--",
  "4": "....-",
  "5": ".....",
  "6": "-....",
  "7": "--...",
  "8": "---..",
  "9": "----.",
};

const BRAILLE = Array.from("⠁⠃⠉⠙⠑⠋⠛⠓⠊⠚⠅⠇⠍⠝⠕⠏⠟⠗⠎⠞⠥⠧⠺⠭⠽⠵");
/** Braille digits: the number sign, then a–j for 1–9 and 0. */
const BRAILLE_NUMBER_SIGN = "⠼";

/**
 * Semaphore: the two arm positions for each letter, as the reader sees them. 0 is straight down,
 * then clockwise: 1 down-left, 2 left, 3 up-left, 4 up, 5 up-right, 6 right, 7 down-right.
 */
export const SEMAPHORE: Record<string, [number, number]> = {
  A: [0, 1],
  B: [0, 2],
  C: [0, 3],
  D: [0, 4],
  E: [0, 5],
  F: [0, 6],
  G: [0, 7],
  H: [1, 2],
  I: [1, 3],
  K: [1, 4],
  L: [1, 5],
  M: [1, 6],
  N: [1, 7],
  O: [2, 3],
  P: [2, 4],
  Q: [2, 5],
  R: [2, 6],
  S: [2, 7],
  T: [3, 4],
  U: [3, 5],
  Y: [3, 6],
  J: [4, 6],
  V: [4, 7],
  W: [5, 6],
  X: [5, 7],
  Z: [6, 7],
};
const DIRECTIONS = [
  "down",
  "down-left",
  "left",
  "up-left",
  "up",
  "up-right",
  "right",
  "down-right",
];

const PHONE_KEYS = ["ABC", "DEF", "GHI", "JKL", "MNO", "PQRS", "TUV", "WXYZ"];
const phoneKey = (letter: string) => `${PHONE_KEYS.findIndex(keys => keys.includes(letter)) + 2}`;

export type ReferenceTable = {id: string; title: string; columns: string[]; rows: string[][]};

const alphabet: ReferenceTable = {
  id: "alphabet",
  get title() {
    return m.core_lib_ref_alphabet_title();
  },
  get columns() {
    return [
      m.core_lib_ref_col_letter(),
      m.core_lib_ref_col_number(),
      m.core_lib_ref_col_binary(),
      m.core_lib_ref_col_nato(),
      m.core_lib_ref_col_morse(),
      m.core_lib_ref_col_braille(),
      m.core_lib_ref_col_semaphore(),
      m.core_lib_ref_col_phone(),
    ];
  },
  rows: LETTERS.map((letter, i) => [
    letter,
    `${i + 1}`,
    (i + 1).toString(2).padStart(5, "0"),
    NATO[i]!,
    MORSE[letter]!,
    BRAILLE[i]!,
    SEMAPHORE[letter]!.map(position => DIRECTIONS[position]).join(" + "),
    phoneKey(letter),
  ]),
};

const numbers: ReferenceTable = {
  id: "numbers",
  get title() {
    return m.core_lib_ref_numbers_title();
  },
  get columns() {
    return [
      m.core_lib_ref_col_digit(),
      m.core_lib_ref_col_morse(),
      m.core_lib_ref_col_braille(),
      m.core_lib_ref_col_binary(),
    ];
  },
  rows: Array.from("1234567890").map(digit => [
    digit,
    MORSE[digit]!,
    BRAILLE_NUMBER_SIGN + BRAILLE[digit === "0" ? 9 : Number(digit) - 1]!,
    Number(digit).toString(2).padStart(4, "0"),
  ]),
};

const ELEMENTS = `H Hydrogen|He Helium|Li Lithium|Be Beryllium|B Boron|C Carbon|N Nitrogen|O Oxygen|F Fluorine|Ne Neon|Na Sodium|Mg Magnesium|Al Aluminium|Si Silicon|P Phosphorus|S Sulfur|Cl Chlorine|Ar Argon|K Potassium|Ca Calcium|Sc Scandium|Ti Titanium|V Vanadium|Cr Chromium|Mn Manganese|Fe Iron|Co Cobalt|Ni Nickel|Cu Copper|Zn Zinc|Ga Gallium|Ge Germanium|As Arsenic|Se Selenium|Br Bromine|Kr Krypton|Rb Rubidium|Sr Strontium|Y Yttrium|Zr Zirconium|Nb Niobium|Mo Molybdenum|Tc Technetium|Ru Ruthenium|Rh Rhodium|Pd Palladium|Ag Silver|Cd Cadmium|In Indium|Sn Tin|Sb Antimony|Te Tellurium|I Iodine|Xe Xenon|Cs Caesium|Ba Barium|La Lanthanum|Ce Cerium|Pr Praseodymium|Nd Neodymium|Pm Promethium|Sm Samarium|Eu Europium|Gd Gadolinium|Tb Terbium|Dy Dysprosium|Ho Holmium|Er Erbium|Tm Thulium|Yb Ytterbium|Lu Lutetium|Hf Hafnium|Ta Tantalum|W Tungsten|Re Rhenium|Os Osmium|Ir Iridium|Pt Platinum|Au Gold|Hg Mercury|Tl Thallium|Pb Lead|Bi Bismuth|Po Polonium|At Astatine|Rn Radon|Fr Francium|Ra Radium|Ac Actinium|Th Thorium|Pa Protactinium|U Uranium|Np Neptunium|Pu Plutonium|Am Americium|Cm Curium|Bk Berkelium|Cf Californium|Es Einsteinium|Fm Fermium|Md Mendelevium|No Nobelium|Lr Lawrencium|Rf Rutherfordium|Db Dubnium|Sg Seaborgium|Bh Bohrium|Hs Hassium|Mt Meitnerium|Ds Darmstadtium|Rg Roentgenium|Cn Copernicium|Nh Nihonium|Fl Flerovium|Mc Moscovium|Lv Livermorium|Ts Tennessine|Og Oganesson`;

const elements: ReferenceTable = {
  id: "elements",
  get title() {
    return m.core_lib_ref_elements_title();
  },
  get columns() {
    return [m.core_lib_ref_col_number(), m.core_lib_ref_col_symbol(), m.core_lib_ref_col_name()];
  },
  rows: ELEMENTS.split("|").map((entry, i) => {
    const [symbol = "", name = ""] = entry.split(" ");
    return [`${i + 1}`, symbol, name];
  }),
};

const STATES = `AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming`;

const states: ReferenceTable = {
  id: "states",
  get title() {
    return m.core_lib_ref_states_title();
  },
  get columns() {
    return [m.core_lib_ref_col_code(), m.core_lib_ref_col_state()];
  },
  rows: STATES.split("|").map(entry => [entry.slice(0, 2), entry.slice(3)]),
};

const roman: ReferenceTable = {
  id: "roman",
  get title() {
    return m.core_lib_ref_roman_title();
  },
  get columns() {
    return [m.core_lib_ref_col_numeral(), m.core_lib_ref_col_value()];
  },
  rows: [
    ["I", "1"],
    ["IV", "4"],
    ["V", "5"],
    ["IX", "9"],
    ["X", "10"],
    ["XL", "40"],
    ["L", "50"],
    ["XC", "90"],
    ["C", "100"],
    ["CD", "400"],
    ["D", "500"],
    ["CM", "900"],
    ["M", "1000"],
  ],
};

/** English letter frequency in running text, most common first (percent). */
const FREQUENCY: [string, number][] = [
  ["E", 12.7],
  ["T", 9.1],
  ["A", 8.2],
  ["O", 7.5],
  ["I", 7.0],
  ["N", 6.7],
  ["S", 6.3],
  ["H", 6.1],
  ["R", 6.0],
  ["D", 4.3],
  ["L", 4.0],
  ["C", 2.8],
  ["U", 2.8],
  ["M", 2.4],
  ["W", 2.4],
  ["F", 2.2],
  ["G", 2.0],
  ["Y", 2.0],
  ["P", 1.9],
  ["B", 1.5],
  ["V", 0.98],
  ["K", 0.77],
  ["J", 0.15],
  ["X", 0.15],
  ["Q", 0.095],
  ["Z", 0.074],
];

const frequency: ReferenceTable = {
  id: "frequency",
  get title() {
    return m.core_lib_ref_frequency_title();
  },
  get columns() {
    return [m.core_lib_ref_col_letter(), m.core_lib_ref_col_percent()];
  },
  rows: FREQUENCY.map(([letter, percent]) => [letter, `${percent}`]),
};

export const REFERENCE_TABLES = [alphabet, numbers, elements, states, roman, frequency];

/** A table as tab-separated text, with its header: pastes into a sheet as cells. */
export const tableAsTsv = (table: ReferenceTable) =>
  [table.columns, ...table.rows].map(row => row.join("\t")).join("\n");
