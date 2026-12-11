@echo off
rem KoboldCpp をルーターモードで起動する。
rem   KOBOLDCPP … koboldcpp.exe の場所（自分の環境に合わせて書き換える）
rem   models フォルダの *.kcpps … モデルごとの設定。.env の LLM_CHAT_MODEL に書いたファイル名のモデルで返事する
rem   最初に読み込むモデルは --config で指定する（VRAM 12GB 程度なら qwen3-14b-q4.kcpps にする）

set KOBOLDCPP=C:\koboldcpp\koboldcpp.exe
set MODELS=%~dp0..\models

"%KOBOLDCPP%" --config "%MODELS%\qwen38-27b-q3.kcpps" --admin --admindir "%MODELS%" --routermode
