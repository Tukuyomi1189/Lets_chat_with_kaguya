# 施設データの出典

このリポジトリには施設データそのものは入っていません。`scripts/poi-import.js` を実行すると、
[OpenPOI API](https://docs.openpoiapi.com/) から施設データを取得して `data/poi.sqlite` に保存します。
取得したデータは、市区町村の判定とジャンル分けのために加工して使います。

Bot は、おでかけ相談の結果の下と「出典」ボタンで出典を表示します（`src/poi/credits.js`）。

## 出典

- 出典：OpenPOI API（https://openpoiapi.com/attribution.html ）
  - OpenPOI API は、次のデータを編集・加工してまとめたものです。施設ごとの出典とライセンスは、
    DB の `attributions`・`licenses` 列にそのまま残しています。
  - Overture Maps Foundation, overturemaps.org（CDLA-Permissive-2.0）
  - Foursquare OS Places（Apache License 2.0。下の NOTICE を参照）
  - Japan Food Facilities（各自治体・厚生労働省のオープンデータを加工して作成）
  - 「国土数値情報（鉄道データ・学校データ・市町村役場等及び公的集会施設データ）」（国土交通省）を加工して作成（CC BY 4.0）
- 市区町村の一覧（`src/data/municipalities.json`）：「国土数値情報（行政区域データ）」（国土交通省）を加工して作成（CC BY 4.0）
- 市区町村ごとの取り込み範囲（`src/data/municipality_bbox.json`）：上記の施設データの位置から求めたもの

データは無償・無保証で、閉店や移転が反映されていないことがあります。

## Foursquare OS Places の NOTICE

以下は https://opensource.foursquare.com/places-notice-txt/ の全文です。
このリポジトリでは、OpenPOI API を通して取得したデータを、市区町村の判定とジャンル分けのために加工して使います。

```
© 2026 Foursquare Labs, Inc. All rights reserved.

The Foursquare OS Places dataset (the "Data") is licensed under the Apache License, Version 2.0 (the "License"). You may not use, modify, or distribute the Data except in compliance with the License.

As set forth more fully in the License, if you use, modify, or distribute the Data, you must:
– provide recipients with a copy of the License.
– if applicable, include prominent notices to the extent you've changed the Data.
– preserve attribution to Foursquare, including preserving the full content of this NOTICE.txt file.

To ensure appropriate attribution to Foursquare, we recommend the following:
– if using/distributing the Data in flat file form as-is or after making changes/modifications: include this NOTICE.txt file, which may be modified to include an additional notice of your changes/modifications, if any.
– if using/distributing the Data in API form as-is or after making changes/modifications: include a copy of the content from this NOTICE.txt file prominently in your developer documentation for such API, which may be modified to include an additional notice of your changes/modifications, if any.

You may obtain a copy of the License at:
http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, the Data distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

See the License for the specific language governing permissions and limitations under the License.
```
