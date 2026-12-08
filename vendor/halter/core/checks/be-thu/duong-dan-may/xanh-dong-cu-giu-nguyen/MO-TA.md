Green case for K14: a project built before D14 (like the two sample projects, which are read-only) already has an absolute
import line. This commit edits the file but leaves that line as it was. Only added lines count, so an old project is not
forced to rewrite history it does not touch. The check must not report red.
