"""Kinship computation: shortest path finding and relationship titles.

Pure functions over a simple adjacency structure so the logic can be unit
tested without a database.
"""
from collections import deque
from dataclasses import dataclass, field


@dataclass
class Graph:
    """Undirected adjacency map: person id -> set of neighbour ids.

    Parent/child edges are bidirectional for traversal because a kinship path
    may run upwards then downwards (e.g. through a common ancestor).
    """

    edges: dict = field(default_factory=dict)
    kinds: dict = field(default_factory=dict)
    # Oriented parent -> child edges, used to tell "up" from "down" steps.
    parent_child: set = field(default_factory=set)

    def add_node(self, node_id) -> None:
        self.edges.setdefault(node_id, set())

    def connect(self, a, b, kind: str = "relation") -> None:
        self.add_node(a)
        self.add_node(b)
        self.edges[a].add(b)
        self.edges[b].add(a)
        self.kinds[(a, b)] = kind
        self.kinds[(b, a)] = kind

    def connect_parent_child(self, parent, child) -> None:
        """Add an oriented parent -> child edge."""
        self.connect(parent, child, "parent_child")
        self.parent_child.add((parent, child))

    def is_parent_of(self, a, b) -> bool:
        """True when a is a parent of b."""
        return (a, b) in self.parent_child

    def neighbours(self, node_id):
        return self.edges.get(node_id, set())


def build_graph(relationships) -> Graph:
    """Build a Graph from an iterable of (parent_id, child_id) tuples."""
    graph = Graph()
    for parent_id, child_id in relationships:
        graph.connect_parent_child(parent_id, child_id)
    return graph


def shortest_path(graph: Graph, source, target):
    """Return the list of node ids on the shortest path, or None.

    Ties are broken deterministically by sorted node id so repeated calls
    return a stable answer.

    Only parent/child edges are traversed: kinship is defined by blood lines,
    so marriage, divorce and adoption-of-spouse edges must not shortcut the
    result (a cousin marriage should still report "first cousin").
    """
    if source not in graph.edges or target not in graph.edges:
        return None
    if source == target:
        return [source]

    if source == target:
        return [source]

    previous = {source: None}
    queue = deque([source])

    while queue:
        current = queue.popleft()
        # Kinship edges only: skip marriages and other union relationships.
        neighbours = [
            n
            for n in graph.neighbours(current)
            if graph.is_parent_of(current, n) or graph.is_parent_of(n, current)
        ]
        for neighbour in sorted(neighbours, key=lambda n: str(n)):
            if neighbour in previous:
                continue
            previous[neighbour] = current
            if neighbour == target:
                path = []
                node = target
                while node is not None:
                    path.append(node)
                    node = previous[node]
                return list(reversed(path))
            queue.append(neighbour)
    return None


# --- Kinship title tables -------------------------------------------------

# Direct lineage titles, indexed by generation distance.
# Ancestors as seen from the descendant: father, mother, grandfather, ...
ANCESTOR_TITLES = {
    (1, 0): ["father", "mother"],
    (2, 0): ["grandfather", "grandmother"],
    (3, 0): ["great-grandfather", "great-grandmother"],
    (4, 0): ["great-great-grandfather", "great-great-grandmother"],
}

# Descendants as seen from the ancestor: son, daughter, grandson, ...
DESCENDANT_TITLES = {
    (1, 0): ["son", "daughter"],
    (2, 0): ["grandson", "granddaughter"],
    (3, 0): ["great-grandson", "great-granddaughter"],
    (4, 0): ["great-great-grandson", "great-great-granddaughter"],
}

# Collateral titles keyed by (up_generations, down_generations).
# `up` is how many generations the source climbed to the common ancestor and
# `down` is how many generations the target descends from it.
# Each entry holds the male and female form of the title for the source.
COLLATERAL_TITLES = {
    # Siblings: the source climbed one generation and the target descends one.
    (1, 1): ["brother", "sister"],
    # up > down: the source climbed further, so the source is the younger
    # generation (nephew/niece, uncle/aunt, ...).
    (2, 1): ["nephew", "niece"],
    (3, 1): ["great-nephew", "great-niece"],
    (3, 2): ["uncle", "aunt"],
    (4, 2): ["great-uncle", "great-aunt"],
    (4, 3): ["grand-uncle", "grand-aunt"],
    # up < down: the source climbed less, so the source is the older
    # generation and the title describes the source relative to the target.
    (1, 2): ["uncle", "aunt"],
    (1, 3): ["great-uncle", "great-aunt"],
    (2, 3): ["grand-uncle", "grand-aunt"],
    (2, 4): ["great-uncle", "great-aunt"],
}

# Bengali kinship equivalents (bn) for common titles.
KINSHIP_LOCALES = {
    "bn": {
        "son": "ছেলে",
        "daughter": "মেয়ে",
        "grandson": "নাতি",
        "granddaughter": "নাতনি",
        "great-grandson": "প্রপৌত্রি",
        "great-granddaughter": "প্রপৌত্রী",
        "brother": "ভাই",
        "sister": "বোন",
        "nephew": "ভাইপোতা",
        "niece": "ভাইছোড়ি",
        "uncle": "চাচা",
        "aunt": "মামা",
        "first cousin": "চাচাতো ভাই",
        "second cousin": "দ্বিতীয় চাচাতো ভাই",
        "great-uncle": "চাচার চা",
        "great-aunt": "মামার মা",
        "first cousin once removed": "চাচাতো ভাই (এক ধাপ দূরে)",
        "second cousin once removed": "দ্বিতীয় চাচাতো ভাই (এক ধাপ দূরে)",
        "third cousin": "তৃতীয় চাচাতো ভাই",
        "husband": "স্বামী",
        "wife": "স্ত্রী",
        "father": "পিতা",
        "mother": "মাতা",
    },
    "en": {},
}


def _great_prefix(count: int) -> str:
    return "great-" * max(0, count)


def _localize(title: str, locale: str) -> str:
    table = KINSHIP_LOCALES.get(locale) or {}
    return table.get(title, title)


def _ordinal_cousin(degree: int) -> str:
    ordinals = {
        1: "first",
        2: "second",
        3: "third",
        4: "fourth",
        5: "fifth",
        6: "sixth",
        7: "seventh",
        8: "eighth",
        9: "ninth",
        10: "tenth",
    }
    return ordinals.get(degree, f"{degree}th")


def kinship_title(
    up: int,
    down: int,
    male: bool = True,
    locale: str = "en",
    spouse_link: bool = False,
    subject_male: bool = None,
) -> str:
    """Compute a kinship title from generational distances.

    up:   steps from the source up to the common ancestor
    down: steps from the common ancestor down to the target
    male: whether the person named by the title (the target, for direct
          lineage terms) is masculine
    subject_male: masculine flag for the source, used by collateral terms
          where the title names the source's own relation to the target
    """
    if subject_male is None:
        subject_male = male

    if spouse_link:
        return _localize("husband" if male else "wife", locale)

    if up == 0 and down == 0:
        return "self"

    if down == 0:
        # The target is a direct ancestor of the source.
        key = (up, 0)
        if key in ANCESTOR_TITLES:
            pair = ANCESTOR_TITLES[key]
            return _localize(pair[0 if male else 1], locale)
        prefix = _great_prefix(up - 3)
        base = "grandfather" if up == 2 else "father"
        return _localize(f"{prefix}{base}", locale)

    if up == 0:
        # The target is a direct descendant of the source.
        key = (down, 0)
        if key in DESCENDANT_TITLES:
            pair = DESCENDANT_TITLES[key]
            return _localize(pair[0 if male else 1], locale)
        prefix = _great_prefix(down - 3)
        base = "grandson" if down == 2 else "son"
        return _localize(f"{prefix}{base}", locale)

    # Collateral relationship through a common ancestor. The title names the
    # source's relation to the target, so it follows the source's gender.
    key = (up, down)
    if key in COLLATERAL_TITLES:
        pair = COLLATERAL_TITLES[key]
        return _localize(pair[0 if subject_male else 1], locale)

    if up == down:
        degree = up - 1
        return _localize(f"{_ordinal_cousin(degree)} cousin", locale)

    # Cousin with removals.
    removals = abs(up - down)
    degree = min(up, down) - 1
    return _localize(
        f"{_ordinal_cousin(degree)} cousin, {removals} times removed", locale
    )


def analyse_path(graph: Graph, source, target, genders=None, locales=None):
    """Find the shortest path and describe the relationship between two people.

    Returns a dict with the path, generation distances and a kinship title.
    The relationship type (parent, child, sibling, spouse, cousin) is derived
    by locating the lowest common ancestor along the path.
    """
    genders = genders or {}
    locales = locales or {}
    path = shortest_path(graph, source, target)
    if path is None:
        # No blood connection: the only link may be a marriage.
        if graph.kinds.get((source, target)) == "marriage":
            male = (genders.get(target, "M") == "M")
            locale = locales.get(target) or locales.get(source, "en")
            return {
                "found": True,
                "path": [source, target],
                "path_length": 1,
                "title": kinship_title(
                    0, 0, male=male, locale=locale, spouse_link=True
                ),
                "relationship": "spouse",
                "up": 0,
                "down": 0,
                "turning_index": 0,
            }
        return {
            "found": False,
            "path": [],
            "path_length": None,
            "title": None,
            "relationship": None,
            "up": None,
            "down": None,
        }

    # Walk the path and count generations up and down. A step from parent to
    # child descends; a step from child to parent ascends. The common
    # ancestor sits at the turning point of an up-then-down traversal.
    up, down = 0, 0
    turning_index = 0
    direction = None

    for index in range(1, len(path)):
        previous_node = path[index - 1]
        node = path[index]
        # Descending when the previous node is the parent of this node.
        descending = graph.is_parent_of(previous_node, node)

        if direction is None:
            direction = "down" if descending else "up"
            if direction == "up":
                up += 1
            else:
                down += 1
            continue

        if direction == "up":
            if descending:
                # The turn: this node is the common ancestor. Everything from
                # here on descends toward the target.
                direction = "down"
                turning_index = index - 1
                down += 1
            else:
                up += 1
        else:
            down += 1

    source_gender = genders.get(source, "M")
    target_gender = genders.get(target, "M")
    # Direct lineage terms name the target (its gender selects the form);
    # collateral terms name the source's relation to the target.
    male = target_gender == "M"
    subject_male = source_gender == "M"
    locale = locales.get(target) or locales.get(source, "en")

    if up == 0 and down == 0:
        relationship = "self"
    elif up == 0:
        relationship = "descendant"
    elif down == 0:
        relationship = "ancestor"
    elif up == 1 and down == 1:
        relationship = "sibling"
    else:
        relationship = "cousin"

    title = kinship_title(up, down, male=male, locale=locale, subject_male=subject_male)

    return {
        "found": True,
        "path": path,
        "path_length": len(path) - 1,
        "title": title,
        "relationship": relationship,
        "up": up,
        "down": down,
        "turning_index": turning_index,
    }
