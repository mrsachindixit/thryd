Output demo.gif
Set Shell "bash"
Set FontSize 15
Set Width 1100
Set Height 680
Set Padding 20
Set Theme "Catppuccin Mocha"

Type "thryd --view fixtures/sample-session.jsonl"
Enter
Sleep 1.5s

# Navigate between collapsed conversation threads
Type "k"
Sleep 800ms
Type "j"
Sleep 800ms

# Expand the nested sub-thread to inspect thinking, edits, and pinned test output
Enter
Sleep 2s

# Search inside collapsed steps using Vim search
Type "/refreshPromise"
Enter
Sleep 1.5s

# Collapse all threads back to the clean Q&A view
Type "zM"
Sleep 1.5s
