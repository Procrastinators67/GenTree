"""Unit tests for the kinship engine (no database required)."""
import pytest

from genealogy.kinship import Graph, analyse_path, build_graph, kinship_title, shortest_path


def make_chain():
    """great-grandparent -> grandparent -> parent -> child.

    ids: 0 (g-gp), 1 (gp), 2 (parent), 3 (child)
    """
    return build_graph([(0, 1), (1, 2), (2, 3)])


def test_shortest_path_direct_parent():
    graph = make_chain()
    # The path is returned in source -> target order.
    assert shortest_path(graph, 2, 3) == [2, 3]
    assert shortest_path(graph, 3, 2) == [3, 2]


def test_shortest_path_transitive_ancestor():
    graph = make_chain()
    assert shortest_path(graph, 0, 3) == [0, 1, 2, 3]


def test_shortest_path_none_when_disconnected():
    graph = build_graph([(1, 2)])
    graph.add_node(99)
    assert shortest_path(graph, 1, 99) is None


def test_shortest_path_self():
    graph = make_chain()
    assert shortest_path(graph, 2, 2) == [2]


def test_parent_child_title():
    graph = make_chain()
    result = analyse_path(graph, 2, 3, genders={2: "M", 3: "M"})
    assert result["found"] is True
    assert result["title"] == "son"
    assert result["relationship"] == "descendant"
    assert result["up"] == 0
    assert result["down"] == 1


def test_child_to_parent_title():
    graph = make_chain()
    result = analyse_path(graph, 3, 2, genders={3: "M"})
    assert result["title"] == "father"
    assert result["relationship"] == "ancestor"
    assert result["up"] == 1
    assert result["down"] == 0


def test_siblings_share_a_parent():
    # 1 is the shared parent of 2 and 3.
    graph = build_graph([(1, 2), (1, 3)])
    result = analyse_path(graph, 2, 3, genders={2: "M", 3: "F"})
    assert result["title"] == "brother"
    assert result["relationship"] == "sibling"
    assert result["up"] == 1
    assert result["down"] == 1


def test_sister_title():
    graph = build_graph([(1, 2), (1, 3)])
    result = analyse_path(graph, 3, 2, genders={3: "F"})
    assert result["title"] == "sister"


def test_first_cousin():
    # 1 and 2 are siblings (share parent 0); their children are 3 and 4.
    graph = build_graph([(0, 1), (0, 2), (1, 3), (2, 4)])
    result = analyse_path(graph, 3, 4, genders={3: "M"})
    assert result["title"] == "first cousin"
    assert result["relationship"] == "cousin"
    assert result["up"] == 2
    assert result["down"] == 2


def test_uncle():
    # 1 is sibling of 2; 3 is child of 1 -> 3 is nephew of 2.
    graph = build_graph([(0, 1), (0, 2), (1, 3)])
    result = analyse_path(graph, 3, 2, genders={3: "M"})
    assert result["title"] == "nephew"


def test_aunt():
    graph = build_graph([(0, 1), (0, 2), (1, 3)])
    result = analyse_path(graph, 2, 3, genders={2: "F"})
    assert result["title"] == "aunt"


def test_second_cousin():
    # 0 -> 1 -> 2 (branch A), 0 -> 3 -> 4 (branch B); 5 child of 2, 6 child of 4
    graph = build_graph([(0, 1), (1, 2), (0, 3), (3, 4), (2, 5), (4, 6)])
    result = analyse_path(graph, 5, 6, genders={5: "M"})
    assert result["title"] == "second cousin"


def test_cousin_once_removed():
    # 5 and 6 are first cousins: their parents 2 and 4 are siblings.
    graph = build_graph([(0, 3), (3, 2), (3, 4), (2, 5), (4, 6)])
    result = analyse_path(graph, 5, 6, genders={5: "M"})
    assert result["up"] == 2
    assert result["down"] == 2
    assert result["title"] == "first cousin"


def test_cousin_twice_removed():
    # 6 is the child of 5's first cousin -> one generation of removal.
    # 0 -> 1 (branch A: 1 -> 2 -> 3), 0 -> 4 (branch B: 4 -> 5 -> 6)
    # 3 and 6 are first cousins once removed.
    graph = build_graph([(0, 1), (1, 2), (2, 3), (0, 4), (4, 5), (5, 6)])
    result = analyse_path(graph, 3, 6, genders={3: "M"})
    assert result["up"] == 3
    assert result["down"] == 3
    assert result["title"] == "second cousin"


def test_bengali_kinship_titles():
    graph = build_graph([(0, 1), (0, 2), (1, 3), (2, 4)])
    result = analyse_path(graph, 3, 4, genders={3: "M"}, locales={3: "bn"})
    assert result["title"] == "চাচাতো ভাই"


def test_bengali_sibling_titles():
    graph = build_graph([(0, 1), (0, 2)])
    result = analyse_path(graph, 1, 2, genders={1: "F"}, locales={1: "bn"})
    assert result["title"] == "বোন"


def test_kinship_title_table():
    # `up` = generations the source climbs to the common ancestor,
    # `down` = generations the target descends from it.
    assert kinship_title(0, 1, male=True) == "son"
    assert kinship_title(0, 1, male=False) == "daughter"
    assert kinship_title(0, 2, male=True) == "grandson"
    assert kinship_title(1, 0, male=True) == "father"
    assert kinship_title(1, 0, male=False) == "mother"
    assert kinship_title(2, 0, male=True) == "grandfather"
    assert kinship_title(2, 2, male=True) == "first cousin"
    assert kinship_title(1, 1, male=True) == "brother"
    assert kinship_title(3, 3, male=True) == "second cousin"
    assert kinship_title(2, 1, male=True) == "nephew"
    assert kinship_title(1, 2, male=True) == "uncle"


def test_analyse_path_not_found():
    graph = build_graph([(1, 2)])
    graph.add_node(77)
    result = analyse_path(graph, 1, 77)
    assert result["found"] is False
    assert result["title"] is None
    assert result["path"] == []


def test_graph_connect_is_symmetric():
    graph = Graph()
    graph.connect("a", "b", "parent_child")
    assert "b" in graph.neighbours("a")
    assert "a" in graph.neighbours("b")
    assert graph.kinds[("a", "b")] == "parent_child"


def test_consanguineous_marriage_does_not_break_path():
    # Two people who are cousins marry; the DAG must still traverse.
    graph = build_graph([(0, 1), (0, 2), (1, 3), (2, 4)])
    graph.connect(3, 4, "marriage")
    result = analyse_path(graph, 3, 4, genders={3: "M"})
    assert result["found"] is True
    # The marriage edge must not mask the biological cousin path.
    assert result["title"] == "first cousin"
