// Asks once per token whether the user is an operator (D50), for the header's Operations link.
import { useEffect, useState } from "react";
import { isOperator } from "./api.js";

export function useOperator(token) {
  const [operator, setOperator] = useState(false);
  useEffect(() => {
    setOperator(false);
    if (!token) return undefined;
    let alive = true;
    isOperator(token).then((yes) => {
      if (alive) setOperator(yes);
    });
    return () => {
      alive = false;
    };
  }, [token]);
  return operator;
}
