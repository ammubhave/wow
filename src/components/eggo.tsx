import {Button} from "@heroui/react";
import {useState} from "react";

export function EggoText({text}: {text: string}) {
  if (text === "!help") {
    return <EggoHelpText />;
  } else if (text === "!stuck") {
    return <EggoStuckText />;
  } else {
    return <span>{text}</span>;
  }
}

function EggoHeader({children}: {children: React.ReactNode}) {
  return (
    <div>
      <p>
        <b>🧇🍳 {children} 🍳🧇</b>
      </p>
      <br />
    </div>
  );
}

function EggoLine({children}: {children: React.ReactNode}) {
  return <p>🥚 {children} </p>;
}

function EggoHelpText() {
  return (
    <div>
      <EggoHeader>Commands:</EggoHeader>
      <EggoLine>
        <b>!stuck</b> - Get a random hint.
      </EggoLine>
      <EggoLine>
        <b>!help</b> - Show this help.
      </EggoLine>
    </div>
  );
}

// Partially ripped from https://beta.vero.site/try
// and https://www.alexirpan.com/2024/04/30/puzzlehunting-201.html
const hints = [
  "CHECK YOUR WORK!",
  "Ask someone else to look. Do not over-explain.",
  "Check again. Look for other ways to read the clues.",
  "Pretend you know nothing about the subject. Read the data in a different way.",
  "Mark the parts you are not sure of. Ask others to check them.",
  "Read the puzzle again. Make sure you used everything.",
  "Make sure you copied everything from the puzzle correctly.",
  "Read the title and flavor text again. Look for allusions, encodings, wordplay, literal meanings and misdirection.",
  "CHECK YOUR WORK!",
  "Tell the chat ALL of your bad ideas.",
  "Search for parts of the puzzle. Add theme words from the puzzle. Use quotes for exact matches.",
  "Ask an AI.",
  "Look for an order. If the puzzle does not give one, find it.",
  "Think like the puzzle author. Find the constraints.",
  "Skip a step. Do what comes after this step.",
  "Read down the first letters.",
  "Clean up your sheet. Order helps you see patterns.",
  "Index numbers into words.",
  "If you have words but no indexes, use nutrimatic: [first][second][third]...",
  "Look for patterns in lengths of words or numbers.",
  "Use positions of items as indexes.",
  "CHECK YOUR WORK!",
  "Search for an encoding.",
  "Categorize if you can.",
  "Read in row-order, column-order, or diagonally.",
  "Convert letters to numbers (or vice versa).",
  "Count everything, then add everything. Look for numbers that match or are multiples.",
  "Look for coinciding letters.",
  "Go deeper. Do the same step again on the result.",
  "CHECK YOUR WORK!",
  "~random anagram~ Anagram the uncertain letters (https://util.in/solver).",
  "Draw what you have in 2D or 3D. Try maps, graphs, globes, keyboards and other layouts.",
  "Read aloud everything that you found.",
  "Ask others if you are missing a reference.",
  "Take a break. Do something else.",
  "CHECK YOUR WORK!",
  "Check the puzzle presentation and formatting.",
];

function EggoStuckText() {
  // Start on a random hint other than #1. Only rendered client-side (chat arrives over a websocket),
  // so the random initial value can't cause a hydration mismatch.
  const [eggoNum, setEggoNum] = useState(() =>
    hints.length <= 1 ? 0 : 1 + Math.floor(Math.random() * (hints.length - 1))
  );

  // Like the initial value, a roll never lands on #1 (the original implementation used index 0 as
  // an "unrolled" sentinel and immediately re-rolled whenever it came up) or on the current hint.
  const rollEggoNum = () => {
    if (hints.length <= 2) return;
    let newEggoNum = eggoNum;
    while (newEggoNum === eggoNum) {
      newEggoNum = 1 + Math.floor(Math.random() * (hints.length - 1));
    }
    setEggoNum(newEggoNum);
  };
  return (
    <div>
      <EggoHeader>Try this</EggoHeader>
      <EggoLine>
        #{eggoNum + 1} - {hints[eggoNum]}
      </EggoLine>
      <br /> <Button onPress={rollEggoNum}>🧇 Roll</Button>
    </div>
  );
}
