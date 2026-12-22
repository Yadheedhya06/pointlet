import { z } from 'zod'
export const rectSchema = z.strictObject({
  space: z.literal('css-viewport'),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
})
export const selection = z.strictObject({
  id: z.uuid(),
  documentId: z.uuid(),
  bounds: rectSchema,
  kind: z.enum(['region', 'element']),
  label: z.string().max(80),
  nodeHandles: z.array(z.uuid()).min(1).max(12),
  viewport: z.strictObject({
    widthCss: z.number().positive(),
    heightCss: z.number().positive(),
    scrollXCss: z.number(),
    scrollYCss: z.number(),
    devicePixelRatio: z.number().positive(),
    visualViewport: z
      .strictObject({
        offsetLeft: z.number(),
        offsetTop: z.number(),
        width: z.number(),
        height: z.number(),
        scale: z.number(),
      })
      .nullable(),
  }),
})
