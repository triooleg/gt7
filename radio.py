"""Allowlisted local clips. Index order FL, FR, RL, RR."""
WHEELS = ("Передняя левая", "Передняя правая", "Задняя левая", "Задняя правая")
HEAT = {
    f"heat{mask}": "Перегрев всех шин." if mask == 15 else
    "Перегрев. " + ". ".join(w for i, w in enumerate(WHEELS) if mask & (1 << i)) + "."
    for mask in range(1, 16)
}
LINES = HEAT.copy()
