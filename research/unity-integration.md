# Unity 路徑匯入與繪製說明

目前工作台輸出 JSON `schemaVersion: "1.4"`。一個檔案同時包含曲線和折線，資料是毫米座標；`conditions.polyline.points` 和原有共用欄位仍保留。新增的交叉目標與九宮格線長比例欄位為附加資訊，舊版路徑欄位仍可照原方式載入。這份說明以 Unity 6.0 API 文件為參照，HTC VIVE Pro 的實際世界尺度與追蹤體驗仍要在裝置上校準。

## 座標與尺寸

- `paper.widthMm`、`paper.heightMm`、`paper.marginMm` 描述紙面尺寸和邊界；PDF 頁面使用同一寬高，請以 100%／實際大小列印。
- `coordinateSystem.origin` 是紙面左上角，X 向右、Y 向下；`points` 按受試者描繪順序從起點排到終點。
- 將紙面左上角放在 Unity 的 `PaperRoot` 原點。若紙面使用 Unity XY 平面，單位換算如下：

```csharp
Vector3 ToPaperLocal(float xMm, float yMm) =>
    new Vector3(xMm / 1000f, -yMm / 1000f, 0f);
```

`PaperRoot` 的位置和旋轉決定紙面在 VR 場景中的擺放方向。線寬也須換算：`paper.lineWidthMm / 1000f` 公尺。不要用紙張寬高重新縮放路徑座標；JSON 已經是定稿實際尺寸。

## 每個條件的路徑欄位

`conditions.curve` 和 `conditions.polyline` 都有：

| 欄位 | Unity 用途 |
|---|---|
| `kind` | 顯示條件：`smooth-curve` 或 `straight-polyline`。 |
| `seed`、`generationAttempt`、`parameters` | 研究記錄與重現路徑設定。實際繪製以匯出的座標為準。 |
| `directionModel` | 16 方位生成資訊；`segmentHeadingDegrees` 是簡化後折線的精確方向角。 |
| `actualLengthMm`、`actualTurnDensityPer100Mm` | 定稿的實測線長與轉折密度。 |
| `minimumCenterlineSpacingMm`、`selfIntersectionCount` | 紙面安全檢查結果。若自交數大於 0 或線距小於共用設定，工作台會標出警告。 |
| `targetCrossingCount`、`crossingTargetMet` | 此條件的預期交叉點數與是否達標。達標須符合指定數量、穿越角度與交叉前後的走向門檻，且沒有碰觸、重疊或共用交叉位置。 |
| `nonCrossingContactCount`、`overlappingSegmentCount`、`sharedCrossingJunctionCount` | 分別表示非穿越碰觸、共線重疊，以及多條路徑支線共用同一交叉位置。這些幾何狀況都不符合目前的生成條件。 |
| `paperCoverage.cellLengthSharesPercent` | 九宮格每格占可畫範圍內總線長的百分比，平均目標為每格約 11.1%。`outOfBoundsLengthMm` 另列超出可畫範圍的線長。 |
| `paperCoverage.fineCellLengthSharesPercent` | 6 × 6 細格的線長比例，供檢查單一九宮格內的局部密集程度。 |
| `startPointMm`、`directionArrowPointsMm` | 起點標記和方向箭頭的毫米座標。 |
| `dashPattern` | 底線的線段長度、空隙、相位和每一節可見區間。 |
| `points` | 繪製用的定稿座標與沿路距離。曲線是依最大 0.15 mm 弦高誤差取樣；折線包含每個簡化後的精確轉角。 |

每個 `points` 項目為 `{ order, x, y, distanceMm }`。`distanceMm` 從起點開始累積，最後一點約等於 `actualLengthMm`。Unity 繪製時可直接依序使用 `points`，不必重新生成或平滑座標。

### 曲線重建資料

`conditions.curve.curveModel.curveSegments` 可重建曲線。每段的 `controlPointsMm` 依序是三次 Bézier 的 P0、P1、P2、P3；`knotInterval` 是樣條解算使用的無因次參數區間。連續段共用端點。曲率接點診斷位於 `curveModel.diagnostics`。研究重現與除錯可用控制點，VR 即時描繪建議直接載入 `points`，讓紙本和 VR 用同一份定稿折線取樣。

### 折線相容欄位

`conditions.polyline.points` 維持既有的 `{ order, x, y, distanceMm }` 欄位。逐點以直線連接；不要圓角化折角。線段順序就是描繪順序，起點是第 0 點。

## 以共用資料畫出虛線

`dashPattern.visibleIntervals` 是沿中心線量出的可見距離區間，例如 `{ startDistanceMm, endDistanceMm }`。它已經包含相位調整和被紙面端點截短的首尾線段。相位定義在 `phaseConvention`：在 `mod(distanceMm + phaseMm, periodMm) < dashLengthMm` 時顯示灰線。建議直接按各區間沿 `points[].distanceMm` 插值起點、終點，並加入兩者之間的原路徑頂點；每一個區間獨立繪製。這樣虛線相位不會在 Bézier 接點或折線轉角重設。

- `lineCap` 是 `butt`，每節虛線兩端平切。
- 曲線 `lineJoin` 是 `round`；折線 `lineJoin` 是 `miter`，`miterLimit` 為 8。折線角要保持尖銳。
- 灰色線使用 `paper.lineColorHex` 和 `paper.lineWidthMm`。

Unity 可為每個可見區間建立一個 `LineRenderer`，把區間內的所有座標依序傳給 `SetPositions`，並設 `numCapVertices = 0`。折線的轉角設 `numCornerVertices = 0`；若目標 Unity 渲染管線仍無法重現尖角或端頭，改用自訂 mesh 沿同一組座標和區間生成線帶。不要重新依每一小段套用 dash shader，否則不同段會各自重設虛線節奏。

## 載入範例

```csharp
[Serializable]
public sealed class RoutePointMm
{
    public int order;
    public float x;
    public float y;
    public float distanceMm;
}

public static Vector3[] ToUnityPositions(IReadOnlyList<RoutePointMm> points)
{
    var positions = new Vector3[points.Count];
    for (int i = 0; i < points.Count; i++)
        positions[i] = new Vector3(points[i].x / 1000f, -points[i].y / 1000f, 0f);
    return positions;
}
```

若使用 JsonUtility，請先建立對應 `conditions`、`paper`、`coordinateSystem` 的序列化類別。建議讀取後檢查 `schemaVersion`、每個條件至少兩點、`order` 遞增、`distanceMm` 不遞減，以及座標在設定頁面範圍內。不可在 Unity 端對曲線再套一次 spline，否則幾何會和 PDF 不同。

## 對照與校準

1. 以 JSON 的毫米寬高建立 Unity 平面，先在 Unity Editor 顯示格線尺規，再確認 100 mm 區段長度。
2. 對照 PDF 的紙面尺寸、起點、折角、曲線取樣點和 `visibleIntervals`。
3. 在 HTC VIVE Pro 內確認頭顯視角、手把可達範圍、追蹤抖動和描繪平面位置。這些屬於裝置實測，不能由 JSON 或瀏覽器驗收代替。

參照 API：Unity 6.0 `LineRenderer` 與 `LineRenderer.SetPositions`：<https://docs.unity3d.com/6000.0/Documentation/ScriptReference/LineRenderer.html>、<https://docs.unity3d.com/6000.0/Documentation/ScriptReference/LineRenderer.SetPositions.html>。
