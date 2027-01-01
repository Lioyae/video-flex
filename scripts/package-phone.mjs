import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const win = process.platform === 'win32'
const gradle = win ? 'gradlew.bat' : './gradlew'
execFileSync(gradle, [':app:assemblePhoneRelease'], {
  cwd: resolve('tv/android'),
  shell: win,
  stdio: 'inherit'
})
const apkDir = resolve('tv/android/app/build/outputs/apk/phone/release')
const info = JSON.parse(readFileSync(resolve(apkDir, 'output-metadata.json'), 'utf8'))
const [apk] = info.elements
if (info.variantName !== 'phoneRelease' || !apk || apk.outputFile.includes('unsigned')) {
  throw new Error('缺少已签名的 Android Phone Release APK')
}
mkdirSync('release', { recursive: true })
const output = resolve('release', 'VideoFlex-' + apk.versionName + '-Android-Phone.apk')
copyFileSync(resolve(apkDir, apk.outputFile), output)
console.log(output)
