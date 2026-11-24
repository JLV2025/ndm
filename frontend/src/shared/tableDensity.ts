/** 常规数据表：数据行最小高度 43px（1920×1200 @100% 基准） */
export const REGULAR_ROW_HEIGHT = 43

/** 超长历史 / 审计表：数据行最小高度 34px，避免长表过高 */
export const DENSE_ROW_HEIGHT = 34

/** 只作用于表体的直接行，表头保持主题默认高度 */
export const regularTableSx = {
  '& > tbody > tr > td': { height: REGULAR_ROW_HEIGHT },
}

export const denseTableSx = {
  '& > tbody > tr > td': { height: DENSE_ROW_HEIGHT },
}
