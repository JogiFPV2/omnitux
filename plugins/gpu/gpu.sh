# GPU w WSL: diagnostyka, CUDA Toolkit, NVIDIA Container Toolkit, OpenGL (WSLg). Dziala jako root.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
row() { printf '{"check":"%s","value":"%s","state":"%s"}\n' "$1" "$(esc "$2")" "$3"; }
export DEBIAN_FRONTEND=noninteractive
export PATH="$PATH:/usr/lib/wsl/lib:/usr/local/cuda/bin"
U=$(awk -F= '/^[[:space:]]*default[[:space:]]*=/{gsub(/[[:space:]]/,"",$2); print $2; exit}' /etc/wsl.conf 2>/dev/null)
[ -n "$U" ] || U=$(getent passwd 1000 | cut -d: -f1)
ubuntu_like() { . /etc/os-release 2>/dev/null; case "$ID $ID_LIKE" in *ubuntu*|*debian*) return 0 ;; esac; return 1; }

case "$OMNITUX_ACTION" in
  list)
    if [ -e /dev/dxg ]; then row "Wirtualne GPU (/dev/dxg)" "jest" ok; else row "Wirtualne GPU (/dev/dxg)" "brak (WSL 1 albo stary sterownik Windows)" błąd; fi
    if have nvidia-smi; then
      q=$(nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader 2>/dev/null | head -n1)
      cu=$(nvidia-smi 2>/dev/null | grep -Eo 'CUDA Version: [0-9.]+' | awk '{print $3}')
      if [ -n "$q" ]; then row "Karta NVIDIA" "$q" ok; row "CUDA ze sterownika" "${cu:-?}" ok
      else row "Karta NVIDIA" "nvidia-smi nie widzi karty" błąd; fi
    else row "Karta NVIDIA" "brak (sterownik NVIDIA instaluje się tylko w Windows)" brak; fi
    if have nvcc; then row "CUDA Toolkit (nvcc)" "$(nvcc --version | grep -Eo 'release [0-9.]+' | awk '{print $2}')" ok
    else row "CUDA Toolkit (nvcc)" "brak" brak; fi
    if have nvidia-ctk; then row "NVIDIA Container Toolkit" "$(nvidia-ctk --version 2>/dev/null | head -n1 | grep -Eo '[0-9]+(\.[0-9]+)+')" ok
    else row "NVIDIA Container Toolkit" "brak" brak; fi
    if have glxinfo; then
      r=$(glxinfo -B 2>/dev/null | awk -F': ' '/OpenGL renderer/{print $2; exit}')
      case "$r" in *D3D12*|*NVIDIA*|*AMD*|*Intel*) row "OpenGL (WSLg)" "$r" ok ;; "") row "OpenGL (WSLg)" "brak ekranu (WSLg wyłączony?)" uwaga ;; *) row "OpenGL (WSLg)" "$r (programowe)" uwaga ;; esac
    else row "OpenGL (WSLg)" "brak glxinfo (akcja „Test OpenGL”)" brak; fi
    if [ -n "$U" ] && runuser -u "$U" -- bash -lc 'python3 -c "import torch" 2>/dev/null'; then
      t=$(runuser -u "$U" -- bash -lc 'python3 -c "import torch;print(torch.__version__, torch.cuda.is_available())"' 2>/dev/null)
      case "$t" in *True) row "PyTorch" "$t" ok ;; *) row "PyTorch" "$t" uwaga ;; esac
    fi
    ;;
  smi) have nvidia-smi || die "Brak nvidia-smi. Zainstaluj aktualny sterownik NVIDIA w Windows."; nvidia-smi ;;
  cuda)
    ubuntu_like || { have pacman && { pacman -Sy --noconfirm --needed cuda; exit $?; }; die "Instalacja CUDA działa w Ubuntu/Debian i Arch."; }
    case "$(uname -m)" in x86_64) ;; *) die "CUDA dla WSL jest tylko dla x86_64." ;; esac
    have curl || { apt-get update -qq && apt-get install -y curl ca-certificates; }
    # Repozytorium NVIDIA "wsl-ubuntu" zawiera tylko toolkit, bez sterownika (sterownik jest w Windows).
    t=$(mktemp -d)
    curl -fsSL -o "$t/k.deb" https://developer.download.nvidia.com/compute/cuda/repos/wsl-ubuntu/x86_64/cuda-keyring_1.1-1_all.deb || die "Nie mogę pobrać klucza repozytorium NVIDIA."
    dpkg -i "$t/k.deb" && rm -rf "$t"
    apt-get update
    pkg=cuda-toolkit; [ -n "$OMNITUX_SET_CUDAVERSION" ] && pkg="cuda-toolkit-$OMNITUX_SET_CUDAVERSION"
    case "$pkg" in *[!a-z0-9-]*) die "Zła wersja CUDA." ;; esac
    apt-get install -y "$pkg" || exit 1
    f=/etc/profile.d/omnitux-cuda.sh
    printf 'export PATH="/usr/local/cuda/bin:$PATH"\nexport LD_LIBRARY_PATH="/usr/local/cuda/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"\n' > "$f"
    /usr/local/cuda/bin/nvcc --version | tail -n 2
    echo "Gotowe. Nowe terminale mają nvcc w PATH."
    ;;
  container)
    have docker || die "Najpierw zainstaluj Docker (plugin Docker / Podman)."
    if ubuntu_like; then
      have gpg || apt-get install -y gnupg
      curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | gpg --dearmor --yes -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
      curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list \
        | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' > /etc/apt/sources.list.d/nvidia-container-toolkit.list
      apt-get update && apt-get install -y nvidia-container-toolkit || exit 1
    elif have pacman; then pacman -Sy --noconfirm --needed nvidia-container-toolkit || exit 1
    else die "Nieobsługiwana dystrybucja."; fi
    nvidia-ctk runtime configure --runtime=docker
    systemctl restart docker 2>/dev/null || service docker restart
    echo "Gotowe. Test: docker run --rm --gpus all nvidia/cuda:12.6.0-base-ubuntu24.04 nvidia-smi"
    ;;
  docker-test)
    have docker || die "Brak Docker."
    docker run --rm --gpus all "${OMNITUX_SET_TESTIMAGE:-nvidia/cuda:12.6.0-base-ubuntu24.04}" nvidia-smi
    ;;
  opengl)
    if ! have glxinfo; then
      if have apt-get; then apt-get update -qq && apt-get install -y mesa-utils; elif have pacman; then pacman -Sy --noconfirm --needed mesa-utils; fi
    fi
    [ -n "$U" ] && runuser -u "$U" -- env DISPLAY="${DISPLAY:-:0}" WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}" XDG_RUNTIME_DIR="/run/user/$(id -u "$U")" glxinfo -B 2>&1 | head -n 20
    ;;
  torch-test)
    [ -n "$U" ] || die "Brak użytkownika."
    runuser -u "$U" -- bash -lc 'python3 - <<"PY"
import torch
print("PyTorch", torch.__version__)
print("CUDA dostępna:", torch.cuda.is_available())
if torch.cuda.is_available():
    print("Karta:", torch.cuda.get_device_name(0))
    x = torch.rand(2000, 2000, device="cuda"); print("Test mnożenia macierzy:", float((x @ x).sum()) > 0)
PY' || echo "PyTorch nie jest zainstalowany. Np.: pip install torch (w venv) albo uv pip install torch."
    ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
