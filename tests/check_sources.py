import re, sys, pathlib
src = (pathlib.Path(__file__).resolve().parent.parent / 'site/js/util.js').read_text()
m = re.search(r"const SOURCES = \[(.*?)\];", src)
items = re.findall(r"'([^']+)'", m.group(1))
assert 'Location' in items, items
assert len(items) == len(set(items))
print('sources ok:', items)
