/**
 * 施設データの出典の表記。おでかけ相談の結果の下と「出典」ボタンで出す。
 *
 * 施設データは OpenPOI API から取り込んでいる。OpenPOI API は、次のデータを編集・加工してまとめたもの。
 * OpenPOI の求めにより、出典として OpenPOI API を書き、出典・ライセンスのページへリンクする。
 * もとのデータごとの出典・ライセンスは、施設ごとに DB の attributions・licenses に残してある。
 * Foursquare のデータの NOTICE は DATA_NOTICE.md に載せている
 */

const ATTRIBUTION_URL = 'https://openpoiapi.com/attribution.html';

const ATTRIBUTION_LINE = '出典: OpenPOI API';

const ATTRIBUTION_TEXT = [
    '**📚 施設データの出典**',
    '',
    `・出典：OpenPOI API（${ATTRIBUTION_URL} ）`,
    '　OpenPOI API は、次のデータを編集・加工してまとめたものです。',
    '　- Overture Maps Foundation, overturemaps.org（CDLA-Permissive-2.0）',
    '　- Foursquare OS Places: © 2026 Foursquare Labs, Inc. All rights reserved. Apache License 2.0（https://opensource.foursquare.com/places-notice-txt/ ）',
    '　- Japan Food Facilities（各自治体・厚生労働省のオープンデータを加工して作成）',
    '　- 「国土数値情報（鉄道データ・学校データ・市町村役場等及び公的集会施設データ）」（国土交通省）を加工して作成（CC BY 4.0）',
    '・市区町村の一覧：「国土数値情報（行政区域データ）」（国土交通省）を加工して作成（CC BY 4.0）',
    '',
    '地域の判定・ジャンル分け・おすすめの点数づけは、このBotが独自に行ったものです。',
    'データは無償・無保証で、閉店や移転が反映されていないことがあります。',
].join('\n');

module.exports = { ATTRIBUTION_LINE, ATTRIBUTION_TEXT, ATTRIBUTION_URL };
