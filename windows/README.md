# Windows 데스크톱 앱

64비트 Windows 10 또는 11에서 `ExpiryManager-Windows-x64.zip`을 모두 풀고 `ExpiryManager.exe`를 실행합니다. 배포본에 포함된 `GettingStarted.txt`에 팀 코드와 바코드 스캐너 사용 방법이 있습니다.

## 빌드

Windows PowerShell 5.1 이상에서 실행합니다. Windows의 .NET Framework 4.8 이상과 기본 x64 C# 컴파일러를 사용합니다. 최초 빌드 시 NuGet에 연결해 버전과 SHA-256이 고정된 WebView2 SDK를 받습니다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\build.ps1 -OutputDirectory C:\Temp\ExpiryManagerRelease
```

출력은 `ExpiryManager-Windows-x64.zip`입니다. `catalog` 폴더의 7자리 바코드 접두어 JSON을 `DrugCatalog.zip` 하나로 묶어 실행 파일과 함께 배포합니다. 빌드 중에 실행하는 테스트는 허용 URL, 제품 DB 요청 범위, 알림 메시지 검증, 알림 음량을 확인합니다.

앱은 바코드 조회 시 `DrugCatalog.zip`에서 해당 접두어에 맞는 JSON을 읽습니다. 파일이 없거나 웹 화면이 최신 제품 정보를 요청하면 WebView2가 웹에서 조회합니다. 화면을 실행하고 팀 데이터를 동기화하려면 인터넷 연결이 필요합니다.

앱은 `https://asitiso.github.io/expiry/?desktop=1`을 전용 WebView2 창에 표시합니다. 다른 사이트로 이동하는 페이지 요청과 새 창을 차단합니다. WebView2 프로필은 `%LOCALAPPDATA%\ExpiryManager\WebView2`에 두어 Windows 앱에서 사용한 팀 선택을 보존합니다. Microsoft Edge WebView2 Runtime 자동 업데이트는 Windows에 설치된 Evergreen Runtime이 담당합니다.
