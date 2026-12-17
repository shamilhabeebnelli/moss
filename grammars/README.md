# Editor grammar

`moss.tmLanguage.json` is a TextMate grammar for moss, so editors that read TextMate grammars can colour
`.moss` files.

It is also the syntax highlighting grammar that a GitHub Linguist pull request requires. That pull request
is not open yet: Linguist asks for at least 2000 files per extension indexed on GitHub in the last year,
spread across repositories, and moss is far below that. Until it lands, GitHub shows no language for
`.moss` files at all, which is why the repository's language bar reads Rust and JavaScript only.

When the count is there, the grammar goes in its own repository with a licence Linguist accepts, and is
added to Linguist with `script/add-grammar`.
