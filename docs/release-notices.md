# Сторонние компоненты

Расширение включает WebLLM 0.2.89 и его компоненты @mlc-ai/web-runtime 0.28.0-dev2, @mlc-ai/web-tokenizers 0.1.6 и @mlc-ai/web-xgrammar 0.1.27 под Apache License 2.0, а также loglevel 1.9.2 под лицензией MIT. Тексты лицензий приложены в папке `licenses`. Источники: https://github.com/mlc-ai/web-llm, https://github.com/apache/tvm, https://github.com/mlc-ai/tokenizers-cpp, https://github.com/mlc-ai/xgrammar и https://github.com/pimterry/loglevel.

Apache TVM — Copyright 2019–2023 The Apache Software Foundation. This product includes software developed at The Apache Software Foundation (http://www.apache.org/).

WebLLM также включает вспомогательный код Microsoft с разрешением, приведённым ниже:

> Copyright (c) Microsoft Corporation.
>
> Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

Qwen3.5-4B распространяется отдельно и загружается при первом запуске; исходная модель опубликована под Apache License 2.0: https://huggingface.co/Qwen/Qwen3.5-4B. Данная информация о компонентах не подтверждает права на автоматизированное использование данных ФинМаяка.

Для загрузки закреплена [сборка MLC q4f16_1](https://huggingface.co/mlc-ai/Qwen3.5-4B-q4f16_1-MLC/tree/44b42469f9e192814bfd90440e3b377d89ba7a13). Файл [qwen.wasm](https://github.com/mlc-ai/binary-mlc-llm-libs/tree/main/web-llm-models/v0_2_87/base) включён в архив. SHA-256 файла `678b0de0a58403011036d32eae82c8b81a10a87f6abb9622ee97db45df96464b`. Условия распространения этой конверсии и бинарного файла требуют отдельного подтверждения.
