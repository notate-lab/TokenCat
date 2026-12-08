# Context Language Model（CLM）アーキテクチャ＆技術解説書・APIリファレンス
**〜外部LLMのコンテキストを自律最適化する、ローカルCPU完結型・超軽量AI Gatewayエンジン〜**

---

## 研究上の背景と位置付け

本プロジェクトで実装しているContext Language Model（CLM）は、本プロジェクトの開発者が独自に考案した概念ではありません。米国の研究機関およびMeta Superintelligence Labsなどに所属する研究者らによって提唱された、コンテキストを言語モデル自身が管理・編集するという考え方を参考にしています。

本実装の基礎となった研究は、Rulin Shao氏ら13名による論文「Context Language Models」（arXiv:2609.37725、2026年9月29日公開）です。

同論文では、従来の言語モデルがコンテキストに情報を追加していく方式に対し、モデル自身がコンテキストを管理し、必要に応じて追加・削除・更新などの編集を行う仕組みが提案されています。コンテキストをファイルとして扱い、モデルがその内容を直接操作できるようにすることが基本的な設計思想です。

TokenCatでは、この基本思想を参考にしながら、独自の軽量Context Language Modelを実装しています。具体的には、バイトレベルのトークナイザー、構造化されたJSON形式によるコンテキスト編集命令、決定論的なコンテキスト編集エンジン、KVキャッシュ管理、SQLiteによるKVキャッシュの外部保存、ONNXによる推論などを実装しています。

これらは原論文の実装をそのまま再現したものではなく、TokenCatにおけるコンテキスト管理・圧縮の用途に合わせて設計・実装したものです。

本プロジェクトは、先行研究によって提唱されたCLMの概念と設計思想に基づく独立した実装であり、CLMという概念自体の原著者や提唱者を主張するものではありません。

### 参考文献

Rulin Shao, Shannon Zejiang Shen, Junjie Oscar Yin, Yuetai Li, Minheng Wang, Hamish Ivison, Radha Poovendran, Nathan Lambert, Teng Xiao, Mike Lewis, Wen-tau Yih, Luke Zettlemoyer, and Pang Wei Koh.

"Context Language Models." arXiv preprint arXiv:2609.37725, 2026.

- 論文: https://arxiv.org/abs/2609.37725
- 論文全文: https://arxiv.org/html/2609.37725v1
- 公式GitHub: https://github.com/facebookresearch/context-language-model


## 1. 概要：CLMとは何か？

**Context Language Model（CLM）** は、ChatGPTのような「質問への回答・文章生成」を行う汎用LLMではなく、**外部LLMに渡す前のコンテキスト（会話履歴・RAG検索結果・システムログ）を自律的に整理・編集・圧縮することに特化した超小型言語モデル（SLM）**です。

### 解決する課題と役割（AI Gateway / 前処理エンジン）
長時間のエージェント稼働やマルチターン対話において、生の履歴をそのまま外部の巨大LLMに送信し続けると、以下のボトルネックが発生します。

* **コンテキスト汚染（Context Pollution）：** 過去の試行錯誤エラーや撤回された仕様変更が残り、LLMの推論精度が低下する。
* **推論コスト・レイテンシの増大：** 冗長な相槌や重複情報まで毎回Prefill計算され、APIコストと応答時間が膨らむ。
* **データプライバシーのリスク：** 機密情報やノイズがフィルタリングされないまま外部APIへ送信される。

CLMはシステムの前段（ローカルCPU環境）に配置され、**「何を残し、何を消し、どう書き換えるか」の意思決定（Policy）**をミリ秒単位で実行します。

---

## 2. アーキテクチャの本質（6つのコア技術）

### ① 「回答生成」ではなく「編集コマンド（JSON）生成」への特化
CLMは自然言語を一切生成せず、コンテキストに対する**構造化された編集操作（JSON形式の `operations`）のみを自己回帰生成**します。

* **PolicyとExecutionの分離：** CLMはあくまで編集指示（JSON）を出す役割に徹し、実際のテキスト配列の書き換え・削除は決定論的なホストプログラム（Python / TypeScript製の Context Editing Engine）が安全に実行します。これにより、書き換え時のハルシネーション（文面の勝手な改変）を構造的に防止します。
* **破損JSONのフォールバック修復：** 最大トークン到達等でJSON末尾が途切れた場合でも、直近の完結したオブジェクト（`}`）までを救出してパースする安全機構を備えています。

### ② 5種類のコンテキスト編集オペレーション
モデルは入力されたインデックス付きテキスト（`[1] ...`, `[2] ...`）の依存関係・重複・時系列を解析し、以下の5つのプリミティブ操作を出力します。

| Action | 役割・処理内容 | JSONスキーマ例 | 適用シーン |
| :--- | :--- | :--- | :--- |
| **KEEP** | 必要情報の維持 | `{"action": "KEEP", "target": 3}` | 有効な契約期限、決定済みの要件、前提条件の保持 |
| **DELETE** | 不要・重複・陳腐化情報の除外 | `{"action": "DELETE", "target": 1}` | 挨拶・相槌ノイズ、撤回された旧仕様、失敗した試行ログの削除 |
| **UPDATE** | 古い情報の最新化・上書き | `{"action": "UPDATE", "target": 1, "content": "..."}` | 仕様変更（MySQL → PostgreSQL）や住所変更の反映 |
| **ADD** | 要約・結論の統合追加 | `{"action": "ADD", "content": "【解決策】..."}` | 複数のエラー試行ログから結論サマリーを新規生成 |
| **REORDER** | 優先順位・重要度による並べ替え | `{"action": "REORDER", "order": [4, 1, 2]}` | ログ末尾にある最優先タスクや最新ステータスを先頭へ移動 |

### ③ CPU単体で動作する超小型設計とByteレベルトークナイザー
* **超軽量パラメータ（`v3`: 約22.4M）：** 機能をコンテキスト編集に限定することで、GPU不要・ローカルCPUのみで高速推論が可能なサイズに収めています。
* **語彙数 260 のByteトークナイザー：** サブワード辞書（BPE等）を持たず、UTF-8の生のバイト値（`0`〜`255`）に4つの特殊トークンを加えた**計260語彙**を採用しています。
  * `0〜255`: UTF-8 Byte値
  * `256`: `[PAD]` / `257`: `[BOS]` / `258`: `[EOS]` / `259`: `[SEP]`
  * **技術的メリット：** Embedding層とLM Headのパラメータ数を極小化でき、未知語（OOV）が原理上発生しません。最大系列長は **2,048バイト**（日本語で約600〜700文字相当）です。

### ④ KVキャッシュの独立管理と部分再計算（RoPE整合性対応）
通常のLLM推論とは異なり、CLMはコンテキストが動的に編集（末尾追加・途中削除・置換）されることを前提としています。

* **Pre-computed RoPE（回転位置埋め込み）：** `max_seq_len=2048` までの回転角（`freqs_cis`）を事前計算し、推論時の開始位置（`start_pos`）に応じてスライス適用します。
* **部分再計算（Partial Recomputation）：**
  * **末尾追加時：** 既存の `past_key_values` を維持し、新規追加された差分トークンのみ Forward 計算を行います。
  * **途中編集時：** `truncate_kv_cache(past_kv, keep_length)` により、変更が発生したインデックス位置以降のキャッシュのみを切り詰め、それ以降だけを再計算します（変更前のプレフィックス計算を完全に再利用）。

### ⑤ CAG（Cache-Augmented Generation）的な永続化・再利用
* **SQLiteによる状態分離保存：** 編集済みのコンテキスト配列（JSON）と、その時点のTransformer全層のKey/Valueテンソル（バイナリシリアライズした `kv_blob`）をSQLite（`CAGContextStore`）に永続化します。
* **バージョン整合性チェック：** セッション復元時に `model_version`（モデル世代および系列長）を検証し、一致する場合はキャッシュを即座にロードして差分計算のみを実行、不一致の場合は安全にキャッシュを破棄して再構築します。

### ⑥ ONNX / INT8動的量子化によるエッジデプロイ
PyTorchの複素数演算（`torch.view_as_complex` 等）を含むRoPE処理は、そのままではONNXエクスポートや一部ランタイムで非対応となるため、推論専用のラッパー（`ONNXExportWrapper`）を実装しています。

* **RoPEの実数演算展開：** 事前計算した `cos_cached` / `sin_cached` を用い、偶数・奇数インデックスのテンソル演算（`xq_r * cos - xq_i * sin` 等）へ完全に分解して静的グラフ化（Opset 18）。
* **INT8動的量子化（`QuantType.QInt8`）：** 線形層（QKV投影、MLP等）の重みをINT8へ量子化することで、CPU環境（`CPUExecutionProvider`）において**1フォワードあたり約15ms（0.015秒）**の超低レイテンシ推論を実現します。

---

## 3. 入出力フォーマットと処理パイプライン

### 学習・推論時のシーケンス構造
モデル内部には以下の形式でトークン列が入力されます。学習時はプロンプト部分の損失を `ignore_index=-100` でマスクし、ターゲットJSON部分のクロスエントロピー誤差のみを最小化しています。

```text
[BOS] [1] コンテキスト1行目\n[2] コンテキスト2行目 [SEP] {"operations": [...]} [EOS]
|<-------------- プロンプト（損失計算マスク: -100） ------------->|<-- 予測対象（JSON） -->|
```

### 実行例（ビフォー・アフター）

**1. 入力コンテキスト（`context_list`）**
```text
[1] User: データベースはMySQLを採用する予定です
[2] AI: 承知しました。MySQL前提で設計を進めます
[3] User: やっぱり要件が変わったのでデータベースはPostgreSQLに変更します
[4] User: データベースはMySQLを採用する予定です
```

**2. CLMの生成出力（`raw_json`）**
```json
{
  "operations": [
    {"action": "UPDATE", "target": 1, "content": "決定事項: データベースはPostgreSQLを採用する"},
    {"action": "DELETE", "target": 2},
    {"action": "DELETE", "target": 3},
    {"action": "DELETE", "target": 4}
  ]
}
```

**3. Context Editing Engine 適用後の出力（外部LLMへ渡すプロンプト）**
```text
・決定事項: データベースはPostgreSQLを採用する
```

---

## 4. モデル仕様一覧（`v3` / 2048バイト対応版）

| パラメータ / 項目 | 仕様値 | 備考 |
| :--- | :--- | :--- |
| **アーキテクチャ** | Decoder-only Causal Transformer | Pre-LayerNorm構成（`ln1` → Attention → `ln2` → MLP） |
| **総パラメータ数** | 約 22.4M（2,240万） | CPU単体での学習・推論に最適化 |
| **隠れ層次元 (`d_model`)** | 480 | 60次元 × 8ヘッド |
| **アテンションヘッド (`n_heads`)** | 8 | `head_dim = 60` |
| **レイヤー数 (`n_layers`)** | 8 | 8層のTransformerブロック |
| **FFN中間次元 (`d_ff`)** | 1,920 | `4 * d_model`、活性化関数は `GELU` |
| **位置符号化 (Positional Encoding)** | RoPE (Rotary Position Embedding) | θ = 10000.0、ONNX出力時は実数演算に展開 |
| **語彙サイズ (`vocab_size`)** | 260 | UTF-8 Byte (256) + 特殊トークン (4) |
| **最大系列長 (`max_seq_len`)** | 2,048 | 2,048バイト（プロンプト＋出力JSONの合計上限） |
| **推論レイテンシ (ONNX INT8)** | 約 14.9 ms | CPU環境（`CPUExecutionProvider` / 系列長32時点） |

---

## 5. API / クラスリファレンス

### 5.1 `ByteTokenizer`
UTF-8バイト列とトークンIDを相互変換する語彙数260の軽量トークナイザーです。

#### 属性（Attributes）
* `pad_id: int = 256` — パディング用トークンID（`[PAD]`）
* `bos_id: int = 257` — シーケンス開始トークンID（`[BOS]`）
* `eos_id: int = 258` — シーケンス終了トークンID（`[EOS]`）
* `sep_id: int = 259` — プロンプトとターゲットJSONの境界トークンID（`[SEP]`）
* `vocab_size: int = 260` — 総語彙数

#### メソッド（Methods）
* **`encode(text: str, add_bos: bool = False, add_eos: bool = False) -> list[int]`**
  * **概要:** 文字列をUTF-8バイト列にエンコードし、IDのリストを返します。
  * **引数:**
    * `text`: エンコード対象のテキスト
    * `add_bos`: `True` の場合、先頭に `bos_id (257)` を付与
    * `add_eos`: `True` の場合、末尾に `eos_id (258)` を付与
  * **戻り値:** トークンIDの整数リスト（各要素は `0`〜`259`）

* **`decode(ids: list[int]) -> str`**
  * **概要:** トークンIDのリストからUTF-8文字列を復元します。特殊トークン（`256`以上）は自動的に無視され、不正なバイト列は置換文字（`errors="replace"`）で安全にデコードされます。
  * **引数:** `ids` — トークンIDのリスト
  * **戻り値:** デコードされたUTF-8文字列

---

### 5.2 `ContextLanguageModel(nn.Module)`
RoPEおよび独立KVキャッシュ管理を備えたDecoder-only Causal Transformer本体クラスです。

#### コンストラクタ
* **`__init__(cfg: dict)`**
  * **引数 `cfg` キー一覧:** `vocab_size`, `d_model`, `n_heads`, `n_layers`, `d_ff`, `max_seq_len`, `dropout`

#### メソッド（Methods）
* **`forward(input_ids: torch.Tensor, past_key_values: list[tuple[torch.Tensor, torch.Tensor]] | None = None, use_cache: bool = False) -> tuple[torch.Tensor, list | None]`**
  * **概要:** 順伝播を実行し、次トークン予測ロジットと更新後のKVキャッシュを返します。
  * **引数:**
    * `input_ids`: 形状 `(B, T)` の入力トークンIDテンソル（`torch.long`）
    * `past_key_values`: 過去の各層の `(Key, Value)` テンソルペアのリスト（各テンソル形状は `(B, S_past, n_heads, head_dim)`）。初回推論時は `None`
    * `use_cache`: `True` の場合、新しい `past_key_values` を返却
  * **戻り値:** `(logits, next_kv)`
    * `logits`: 形状 `(B, T, vocab_size)` の予測ロジット
    * `next_kv`: `use_cache=True` の場合、全層分の更新済み `(k, v)` リスト

* **`@staticmethod truncate_kv_cache(past_key_values: list[tuple[torch.Tensor, torch.Tensor]] | None, keep_length: int) -> list | None`**
  * **概要:** コンテキストの途中編集（削除・上書き）が発生した際、変更位置以降のKVキャッシュを切り詰めて部分再計算を可能にします。
  * **引数:**
    * `past_key_values`: 既存のKVキャッシュ
    * `keep_length`: 保持する先頭からのトークン長（変更が発生したインデックス位置）
  * **戻り値:** スライスされたKVキャッシュ（`past_key_values` が `None` の場合は `None`）

---

### 5.3 `ONNXExportWrapper(torch.nn.Module)`
PyTorchの複素数演算（`freqs_cis`）を実数テンソル演算（`cos_cached`, `sin_cached`）に展開し、ONNX Opset 18およびINT8動的量子化へ対応させる推論専用ラッパーです。

* **`__init__(base_model: ContextLanguageModel)`**
  * `base_model` の `freqs_cis` から実部（`cos_cached`）と虚部（`sin_cached`）をバッファ登録します。
* **`forward(input_ids: torch.Tensor) -> torch.Tensor`**
  * **引数:** `input_ids` — 形状 `(B, T)` の入力IDテンソル
  * **戻り値:** `logits` — 形状 `(B, T, vocab_size)` の予測ロジット（KVキャッシュなしの静的グラフ推論用）

---

### 5.4 `CAGContextStore`
編集済みコンテキストとKVキャッシュをSQLiteに永続化し、セッション跨ぎの差分計算（CAG: Cache-Augmented Generation）を実現するストレージ管理クラスです。

#### データベーススキーマ（`sessions` テーブル）
| カラム名 | 型 | 説明 |
| :--- | :--- | :--- |
| `session_id` | `TEXT PRIMARY KEY` | セッション識別子 |
| `model_version` | `TEXT` | モデルバージョンおよび最大長（例: `"v3_2048"`） |
| `context_json` | `TEXT` | 最適化済みコンテキスト配列のJSON文字列 |
| `token_length` | `INTEGER` | 保存されているKVキャッシュのトークン長 |
| `kv_blob` | `BLOB` | `torch.save` でバイナリ化した `past_key_values` |
| `updated_at` | `TIMESTAMP` | 最終更新日時 |

#### メソッド（Methods）
* **`__init__(db_path: str = "/content/drive/MyDrive/CLM/clm_cag_store.db")`**
  * SQLiteデータベースへ接続し、`sessions` テーブルが存在しない場合は自動作成します。

* **`save_session(session_id: str, model_version: str, context_items: list[str], past_key_values: list | None) -> None`**
  * **概要:** 現在のコンテキストリストとKVキャッシュをDBに保存（UPSERT）します。
  * **引数:**
    * `session_id`: 保存対象のセッションID
    * `model_version`: 現在のモデルバージョン識別子
    * `context_items`: テキスト行のリスト
    * `past_key_values`: モデルから出力された `past_key_values`

* **`load_session(session_id: str, current_model_version: str, device: str = "cpu") -> tuple[list[str] | None, list | None]`**
  * **概要:** セッションのコンテキストとKVキャッシュを復元します。
  * **引数:**
    * `session_id`: 復元対象のセッションID
    * `current_model_version`: 実行中モデルのバージョン識別子
    * `device`: テンソルのロード先デバイス（`"cpu"` または `"cuda"`）
  * **戻り値:** `(context_items, past_key_values)`
    * セッションが存在しない場合: `(None, None)`
    * バージョン不一致が検知された場合: `(context_items, None)`（キャッシュを安全に破棄し、テキストのみ返却）

---

### 5.5 推論・コンテキスト編集実行関数

#### `run_clm_inference(context_list: list[str], max_new_tokens: int = 512) -> str`
* **概要:** コンテキスト配列を受け取り、KVキャッシュを用いた貪欲法（Greedy Decoding）で編集コマンドJSON文字列を生成します。
* **処理フロー:**
  1. `context_list` を `[1] ...
[2] ...` 形式に整形し、`[BOS]` と `[SEP]` を付与してエンコード。
  2. 初回フォワード（Prefill）でプロンプト全体の `past_kv` を生成。
  3. `[EOS]` が出力されるか、`max_new_tokens` または `max_seq_len (2048)` に達するまで1トークンずつ自己回帰生成。
* **引数:**
  * `context_list`: 整理対象のテキスト行リスト
  * `max_new_tokens`: 最大生成バイト数（デフォルト: `512`）
* **戻り値:** 生成されたJSON文字列（`raw_json_str`）

#### `apply_edits(context_list: list[str], raw_json_str: str) -> list[str]`
* **概要:** CLMが出力したJSON文字列をパース・自動修復し、`context_list` に対して決定論的に編集操作を適用します（Context Editing Engine）。
* **処理仕様:**
  * **自動修復機構:** トークン上限等で末尾が途切れた不完全なJSONに対し、最後の完結した `}` を探索して `]}` を補完することでパース成功率を担保します。
  * **操作適用順序:** `UPDATE`（内容上書き）→ `DELETE`（除外マーク）→ `REORDER`（並び替え、未指定時はインデックス昇順）→ `ADD`（末尾への新規サマリー追加）の順で安全に配列を再構築します。
  * **フォールバック:** 万が一JSONパースに失敗した場合はエラーログを出力し、元の `context_list` を無傷のまま返却します。
* **引数:**
  * `context_list`: 編集前のオリジナルテキストリスト
  * `raw_json_str`: `run_clm_inference` が返したJSON文字列
* **戻り値:** 編集・最適化が完了した新しいテキストリスト
