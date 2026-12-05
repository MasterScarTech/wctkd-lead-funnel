import pathlib
app = (pathlib.Path(__file__).resolve().parent.parent / 'site/js/app.js').read_text()
for needle in ["input#lead-student", "student_name: newStudent", "Student name can", "Student name changed from", "Parent name changed from", "'system')"]:
    assert needle in app, needle
assert "if (!newStudent)" in app and app.index("if (!newStudent)") < app.index("S.updateLead(lead.id, patch)")
print('name edit checks ok')
