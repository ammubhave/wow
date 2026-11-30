import {Button} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useState} from "react";

import {m} from "@/paraglide/messages";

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
      <EggoHeader>{m.ca_eggo_commands()}</EggoHeader>
      <EggoLine>
        <ParaglideMessage
          message={m.ca_eggo_help_stuck}
          markup={{b: ({children}) => <b>{children}</b>}}
        />
      </EggoLine>
      <EggoLine>
        <ParaglideMessage
          message={m.ca_eggo_help_help}
          markup={{b: ({children}) => <b>{children}</b>}}
        />
      </EggoLine>
    </div>
  );
}

// Partially ripped from https://beta.vero.site/try
// and https://www.alexirpan.com/2024/04/30/puzzlehunting-201.html
/** Read at render time, so they follow the current language. */
const getHints = () => [
  m.ca_eggo_hint_check_your_work(),
  m.ca_eggo_hint_2(),
  m.ca_eggo_hint_3(),
  m.ca_eggo_hint_4(),
  m.ca_eggo_hint_5(),
  m.ca_eggo_hint_6(),
  m.ca_eggo_hint_7(),
  m.ca_eggo_hint_8(),
  m.ca_eggo_hint_check_your_work(),
  m.ca_eggo_hint_9(),
  m.ca_eggo_hint_10(),
  m.ca_eggo_hint_11(),
  m.ca_eggo_hint_12(),
  m.ca_eggo_hint_13(),
  m.ca_eggo_hint_14(),
  m.ca_eggo_hint_15(),
  m.ca_eggo_hint_16(),
  m.ca_eggo_hint_17(),
  m.ca_eggo_hint_18(),
  m.ca_eggo_hint_19(),
  m.ca_eggo_hint_20(),
  m.ca_eggo_hint_check_your_work(),
  m.ca_eggo_hint_21(),
  m.ca_eggo_hint_22(),
  m.ca_eggo_hint_23(),
  m.ca_eggo_hint_24(),
  m.ca_eggo_hint_25(),
  m.ca_eggo_hint_26(),
  m.ca_eggo_hint_27(),
  m.ca_eggo_hint_check_your_work(),
  m.ca_eggo_hint_28(),
  m.ca_eggo_hint_29(),
  m.ca_eggo_hint_30(),
  m.ca_eggo_hint_31(),
  m.ca_eggo_hint_32(),
  m.ca_eggo_hint_check_your_work(),
  m.ca_eggo_hint_33(),
];

function EggoStuckText() {
  const hints = getHints();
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
      <EggoHeader>{m.ca_eggo_try_this()}</EggoHeader>
      <EggoLine>
        #{eggoNum + 1} - {hints[eggoNum]}
      </EggoLine>
      <br /> <Button onPress={rollEggoNum}>🧇 {m.ca_eggo_roll()}</Button>
    </div>
  );
}
