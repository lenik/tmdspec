// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { getLocale, t, type Locale } from "../../playground/src/i18n";

const order: Exclude<Locale, "en">[] = ["fr", "it", "de", "es", "ru", "zh_CN", "zh_TW", "ja", "ko", "ar"];

// Each row follows the order of the languages above.
const rows: [string, ...string[]][] = [
  ["Read-only Markdown", "Markdown en lecture seule", "Markdown di sola lettura", "Markdown, nur lesend", "Markdown de solo lectura", "Markdown только для чтения", "只读 Markdown", "唯讀 Markdown", "読み取り専用 Markdown", "읽기 전용 Markdown", "Markdown للقراءة فقط"],
  ["Project directory", "Dossier du projet", "Cartella del progetto", "Projektverzeichnis", "Directorio del proyecto", "Каталог проекта", "项目目录", "專案目錄", "プロジェクトディレクトリ", "프로젝트 디렉터리", "مجلد المشروع"],
  ["Browse…", "Parcourir…", "Sfoglia…", "Durchsuchen…", "Examinar…", "Обзор…", "浏览…", "瀏覽…", "参照…", "찾아보기…", "استعراض…"],
  ["Include hidden files", "Inclure les fichiers cachés", "Includi file nascosti", "Versteckte Dateien einbeziehen", "Incluir archivos ocultos", "Включать скрытые файлы", "包含隐藏文件", "包含隱藏檔案", "隠しファイルを含める", "숨김 파일 포함", "تضمين الملفات المخفية"],
  ["Search directories", "Dossiers de recherche", "Cartelle di ricerca", "Suchverzeichnisse", "Directorios de búsqueda", "Каталоги поиска", "搜索目录", "搜尋目錄", "検索ディレクトリ", "검색 디렉터리", "مجلدات البحث"],
  ["Add search directory", "Ajouter un dossier de recherche", "Aggiungi cartella di ricerca", "Suchverzeichnis hinzufügen", "Añadir directorio de búsqueda", "Добавить каталог поиска", "添加搜索目录", "新增搜尋目錄", "検索ディレクトリを追加", "검색 디렉터리 추가", "إضافة مجلد بحث"],
  ["Add", "Ajouter", "Aggiungi", "Hinzufügen", "Añadir", "Добавить", "添加", "新增", "追加", "추가", "إضافة"],
  ["Remove {name}", "Retirer {name}", "Rimuovi {name}", "{name} entfernen", "Quitar {name}", "Удалить {name}", "移除 {name}", "移除 {name}", "{name} を削除", "{name} 제거", "إزالة {name}"],
  ["History", "Historique", "Cronologia", "Verlauf", "Historial", "История", "历史记录", "歷史記錄", "履歴", "기록", "السجل"],
  ["Cancel", "Annuler", "Annulla", "Abbrechen", "Cancelar", "Отмена", "取消", "取消", "キャンセル", "취소", "إلغاء"],
  ["Undo", "Annuler la modification", "Annulla modifica", "Rückgängig", "Deshacer", "Отменить изменение", "撤销", "復原", "元に戻す", "실행 취소", "تراجع"],
  ["Edit", "Modifier", "Modifica", "Bearbeiten", "Editar", "Изменить", "编辑", "編輯", "編集", "편집", "تعديل"],
  ["Delete", "Supprimer", "Elimina", "Löschen", "Eliminar", "Удалить", "删除", "刪除", "削除", "삭제", "حذف"],
  ["Close", "Fermer", "Chiudi", "Schließen", "Cerrar", "Закрыть", "关闭", "關閉", "閉じる", "닫기", "إغلاق"],
  ["Edit result", "Modifier le résultat", "Modifica risultato", "Ergebnis bearbeiten", "Editar resultado", "Изменить результат", "编辑结果", "編輯結果", "結果を編集", "결과 편집", "تعديل النتيجة"],
  ["Save to document", "Enregistrer dans le document", "Salva nel documento", "Im Dokument speichern", "Guardar en el documento", "Сохранить в документ", "保存到文档", "儲存到文件", "ドキュメントに保存", "문서에 저장", "حفظ في المستند"],
  ["Task state", "État de la tâche", "Stato dell’attività", "Aufgabenstatus", "Estado de la tarea", "Состояние задачи", "任务状态", "工作狀態", "タスクの状態", "작업 상태", "حالة المهمة"],
  ["open", "ouverte", "aperta", "offen", "abierta", "открыта", "未完成", "未完成", "未完了", "열림", "مفتوحة"],
  ["done", "terminée", "completata", "erledigt", "completada", "выполнена", "已完成", "已完成", "完了", "완료", "مكتملة"],
  ["closed", "fermée", "chiusa", "geschlossen", "cerrada", "закрыта", "已关闭", "已關閉", "終了", "닫힘", "مغلقة"],
  ["Select result {number}", "Sélectionner le résultat {number}", "Seleziona il risultato {number}", "Ergebnis {number} auswählen", "Seleccionar el resultado {number}", "Выбрать результат {number}", "选择结果 {number}", "選擇結果 {number}", "結果 {number} を選択", "결과 {number} 선택", "تحديد النتيجة {number}"],
  ["Delete this content and its nested content from the document?", "Supprimer ce contenu et son contenu imbriqué du document ?", "Eliminare questo contenuto e il contenuto nidificato dal documento?", "Diesen Inhalt und seine untergeordneten Inhalte aus dem Dokument löschen?", "¿Eliminar este contenido y su contenido anidado del documento?", "Удалить это содержимое и вложенные элементы из документа?", "从文档中删除此内容及其嵌套内容？", "從文件中刪除此內容及其巢狀內容？", "この内容と入れ子の内容をドキュメントから削除しますか？", "이 내용과 중첩된 내용을 문서에서 삭제할까요?", "هل تريد حذف هذا المحتوى والمحتوى المتداخل معه من المستند؟"],
  ["Delete {count} selected results?", "Supprimer les {count} résultats sélectionnés ?", "Eliminare i {count} risultati selezionati?", "{count} ausgewählte Ergebnisse löschen?", "¿Eliminar los {count} resultados seleccionados?", "Удалить выбранные результаты ({count})?", "删除选中的 {count} 个结果？", "刪除選取的 {count} 個結果？", "選択した {count} 件の結果を削除しますか？", "선택한 결과 {count}개를 삭제할까요?", "هل تريد حذف النتائج المحددة ({count})؟"],
  ["Delete selected ({count})", "Supprimer la sélection ({count})", "Elimina selezionati ({count})", "Auswahl löschen ({count})", "Eliminar selección ({count})", "Удалить выбранные ({count})", "删除所选 ({count})", "刪除所選 ({count})", "選択項目を削除 ({count})", "선택 항목 삭제 ({count})", "حذف المحدد ({count})"],
  ["{loaded} of {total} results loaded", "{loaded} résultats chargés sur {total}", "{loaded} risultati caricati su {total}", "{loaded} von {total} Ergebnissen geladen", "{loaded} de {total} resultados cargados", "Загружено результатов: {loaded} из {total}", "已加载 {loaded} / {total} 个结果", "已載入 {loaded} / {total} 個結果", "{total} 件中 {loaded} 件の結果を読み込みました", "결과 {total}개 중 {loaded}개 로드됨", "تم تحميل {loaded} من {total} نتيجة"],
  ["Load more", "Charger plus", "Carica altri", "Mehr laden", "Cargar más", "Загрузить ещё", "加载更多", "載入更多", "さらに読み込む", "더 불러오기", "تحميل المزيد"],
  ["Changes saved to the document.", "Modifications enregistrées dans le document.", "Modifiche salvate nel documento.", "Änderungen im Dokument gespeichert.", "Cambios guardados en el documento.", "Изменения сохранены в документе.", "更改已保存到文档。", "變更已儲存到文件。", "変更をドキュメントに保存しました。", "변경 사항이 문서에 저장되었습니다.", "تم حفظ التغييرات في المستند."],
  ["Apply changes", "Appliquer les modifications", "Applica modifiche", "Änderungen anwenden", "Aplicar cambios", "Применить изменения", "应用更改", "套用變更", "変更を適用", "변경 사항 적용", "تطبيق التغييرات"],
  ["Parsing query", "Analyse syntaxique de la requête", "Analisi sintattica della query", "Abfrage wird geparst", "Analizando la sintaxis de la consulta", "Разбор запроса", "正在解析查询", "正在解析查詢", "クエリを解析中", "쿼리 구문 분석 중", "جارٍ تحليل الاستعلام"],
  ["Analyzing query", "Analyse de la requête", "Analisi della query", "Abfrage wird analysiert", "Analizando la consulta", "Анализ запроса", "正在分析查询", "正在分析查詢", "クエリを分析中", "쿼리 분석 중", "جارٍ تقييم الاستعلام"],
  ["Reading documents", "Lecture des documents", "Lettura dei documenti", "Dokumente werden gelesen", "Leyendo documentos", "Чтение документов", "正在读取文档", "正在讀取文件", "ドキュメントを読み込み中", "문서 읽는 중", "جارٍ قراءة المستندات"],
  ["Filtering results", "Filtrage des résultats", "Filtro dei risultati", "Ergebnisse werden gefiltert", "Filtrando resultados", "Фильтрация результатов", "正在筛选结果", "正在篩選結果", "結果を絞り込み中", "결과 필터링 중", "جارٍ تصفية النتائج"],
  ["Joining sources", "Jointure des sources", "Unione delle sorgenti", "Quellen werden verknüpft", "Combinando fuentes", "Соединение источников", "正在连接数据源", "正在連接資料來源", "ソースを結合中", "소스 결합 중", "جارٍ ربط المصادر"],
  ["Sorting results", "Tri des résultats", "Ordinamento dei risultati", "Ergebnisse werden sortiert", "Ordenando resultados", "Сортировка результатов", "正在排序结果", "正在排序結果", "結果を並べ替え中", "결과 정렬 중", "جارٍ ترتيب النتائج"],
  ["Preparing results", "Préparation des résultats", "Preparazione dei risultati", "Ergebnisse werden vorbereitet", "Preparando resultados", "Подготовка результатов", "正在准备结果", "正在準備結果", "結果を準備中", "결과 준비 중", "جارٍ إعداد النتائج"],
];

const translations = new Map(rows.map(([key, ...values]) => [key, values]));

export function tr(key: string, values: Record<string, string | number> = {}): string {
  const locale = getLocale();
  const index = order.indexOf(locale as Exclude<Locale, "en">);
  const translated = index >= 0 ? translations.get(key)?.[index] : undefined;
  if (translated === undefined) return t(key, values);
  return translated.replace(/\{(\w+)\}/g, (m, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : m);
}
