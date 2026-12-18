import { expect, test } from '@playwright/test'

for (const author of [
  { name: '手快的作者', speed: 65, prose: 20, structure: 20, rushWords: 6800, refineEffect: '2.0' },
  { name: '擅长精修的作者', speed: 20, prose: 70, structure: 70, rushWords: 4000, refineEffect: '4.5' },
]) {
  test(`${author.name}写《旧城异闻录》第三章`, async ({ page }) => {
    await page.goto('/')
    await page.getByPlaceholder('例如：第一世界').fill(author.name)
    await page.getByRole('button', { name: '创建世界', exact: true }).click()
    await page.getByRole('button', { name: /开启全新商业连载/ }).click()
    const setup = page.getByRole('dialog').filter({ hasText: '新书立项' })
    await setup.getByPlaceholder(/输入书名/).fill('旧城异闻录')
    await setup.getByRole('button', { name: '在 书盟中文网 开书' }).click()
    const saveKey = async () => page.evaluate(() => {
      const registry = JSON.parse(localStorage.getItem('freelancer-survival-worlds-v1')!)
      return `freelancer-survival-world-${registry.currentWorldId}-save-v1`
    })
    const key = await saveKey()
    const readSave = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key)
    await expect.poll(async () => (await readSave())?.state.careerProjects.length).toBe(1)
    await page.evaluate(({ author, key }) => {
      const save = JSON.parse(localStorage.getItem(key)!)
      const { state } = save
      const book = state.careerProjects[0]
      Object.assign(book, { totalChapters: 2, wordCount: 6000 })
      book.publication.firstPublishedDay = state.day
      Object.assign(state.authorProfile.skills, {
        writingSpeed: author.speed, prose: author.prose, structure: author.structure,
      })
      state.authorProfile.writingPractice = {
        writingDays: 12, rushDays: 6, revisionDays: 6, specialties: [],
      }
      state.actedThisSlot = false
      state.stats.energy = 100
      localStorage.setItem(key, JSON.stringify(save))
    }, { author, key })
    await page.reload()
    await page.getByText('人物档案', { exact: false }).first().click()
    const specialty = author.speed > 20 ? '高效码字' : '情节打磨'
    const button = page.getByRole('button', { name: `培养${specialty}（1 点）` })
    await expect(button).toBeEnabled()
    await page.getByRole('button', { name: '打开写作工坊' }).click()
    const workshop = page.getByRole('dialog').filter({ hasText: '旧城异闻录' })
    const rush = workshop.getByRole('button', { name: /赶稿加写/ })
    const refine = workshop.getByRole('button', { name: /回头打磨/ })
    await expect(rush).toContainText(author.rushWords.toLocaleString('zh-CN'))
    await expect(refine).toContainText(author.refineEffect)
    await rush.click()
    await expect.poll(async () => (await readSave())?.state.careerProjects[0]?.publication.draftWords)
      .toBe(author.rushWords)
    expect((await readSave()).state.careerProjects[0].wordCount).toBe(6000)
    await page.getByRole('button', { name: '打开写作工坊' }).click()
    await workshop.getByRole('button', { name: '发布这一章' }).click()
    await workshop.getByRole('button', { name: '关闭', exact: true }).last().click()
    await expect.poll(async () => (await readSave())?.state.careerProjects[0]?.wordCount)
      .toBe(6000 + author.rushWords)
    const updated = (await readSave()).state
    expect(updated.careerProjects[0].totalChapters).toBe(3)
    expect(updated.authorProfile.writingPractice.writingDays).toBe(13)
    await button.click()
    const specialtyId = author.speed > 20 ? 'efficient-drafting' : 'plot-revision'
    await expect.poll(async () => (await readSave())?.state.authorProfile.writingPractice.specialties)
      .toEqual([specialtyId])
    await page.reload()
    await expect(page.getByText(specialty, { exact: true })).toBeVisible()
  })
}
