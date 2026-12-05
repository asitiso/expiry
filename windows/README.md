# Windows 데스크톱 앱

64비트 Windows 10 또는 11에서 `ExpiryManager-Windows-x64.zip`을 모두 풀고 `ExpiryManager.exe`를 실행합니다. 배포본에 포함된 `GettingStarted.txt`에 팀 코드와 바코드 스캐너 사용 방법이 있습니다.

## 빌드

Windows PowerShell 5.1 이상에서 실행합니다. Windows의 .NET Framework 4.8 이상과 기본 x64 C# 컴파일러를 사용합니다. 최초 빌드 시 NuGet에 연결해 버전과 SHA-256이 고정된 WebView2 SDK를 받습니다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\build.ps1 -OutputDirectory C:\Temp\ExpiryManagerRelease
```

출력은 `ExpiryManager-Windows-x64.zip`입니다. `catalog` 폴더의 7자리 바코드 접두어 JSON을 `DrugCatalog.zip` 하나로 묶어 실행 파일과 함께 배포합니다. 빌드 중에 실행하는 테스트는 허용 URL, 제품 DB 요청 범위, 알림 메시지 검증, 알림 음량을 확인합니다.

앱은 바코드 조회 시 `DrugCatalog.zip`에서 해당 접두어에 맞는 JSON을 읽습니다. 파일이 없거나 웹 화면이 최신 제품 정보를 요청하면 WebView2가 웹에서 조회합니다. 화면을 실행하고 팀 데이터를 동기화하려면 인터넷 연결이 필요합니다.

앱은 `https://asitiso.github.io/expiry/?desktop=1`을 전용 WebView2 창에 표시합니다. 다른 사이트로 이동하는 페이지 요청과 새 창을 차단합니다. `%LOCALAPPDATA%\ExpiryManager\WebView2` 경로에 팀과 이름, 대시보드 필터, 알림음 설정을 보존합니다. 팀별 유효기간 기준은 팀 문서에 저장해 웹과 Windows에 적용합니다. Microsoft Edge WebView2 Runtime 자동 업데이트는 Windows에 설치된 Evergreen Runtime이 담당합니다.

첫 수동 실행 시 현재 Windows 사용자의 시작 프로그램에 등록합니다. 설정에서 해제하면 이후 실행에도 꺼진 상태를 보존합니다. Windows 로그인 시 알림 영역에서 시작하며 정기 알림이 도착하면 창을 엽니다. 압축을 푼 폴더를 옮긴 뒤에는 새 경로에서 프로그램을 직접 실행해 등록 경로를 갱신할 수 있습니다.

## 주문처찾기 탭에서 실행

`ExpiryManager.exe --embedded <부모 HWND> <부모 PID>`로 Windows 자식 창을 실행합니다. 완료 응답은 표준 출력의 `expiry-embedded-ready` JSON 한 줄이며 자식 `hwnd`를 포함합니다. 정기 알림은 `expiry-show-weekly`, 중복 실행에서 돌아오라는 요청은 `expiry-embedded-activate`를 보냅니다. 부모는 표준 입력에 `{"type":"close"}`와 줄바꿈을 보내 프로그램을 종료할 수 있습니다.

탭과 독립 창은 같은 WebView2 프로필을 사용합니다. 이미 앱이 실행 중이면 두 번째 탭의 실행은 `expiry-embedded-error`의 `instance-busy`를 반환합니다. 통합 모드의 자동 실행은 주문처찾기에서 관리합니다.
