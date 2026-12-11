"""Backend configuration — environment-driven (AGENTS.md §3.5)."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All backend configuration; every value overridable via environment/.env."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    version: str = "0.1.0"
    environment: str = "development"
    fleet_api_key: str = "dev-only-key"
    cors_origins: list[str] = ["http://localhost:3000"]
    database_url: str = "sqlite+aiosqlite:///./fleet_dev.db"
    artifact_dir: Path = Path("./data/artifacts")
    # Measured benchmark artifacts written by `make benchmark`; the dashboard
    # reads these, never invented rows (AGENTS.md Law 1).
    benchmark_results_dir: Path = Path("./experiments/results")
    minio_endpoint: str = ""  # empty -> local artifact store
    minio_access_key: str = "minioadmin"
    minio_secret_key: str = "minioadmin"
    minio_bucket: str = "fleet-artifacts"
    minio_secure: bool = False
    robot_count: int = 5
    task_count: int = 20
    seed: int = 42
    policy: str = "nearest"
    # Simulation mode: "headless" (deterministic in-process sim, default) or
    # "gazebo" (start the optional ROS 2 bridge scaffolding beside the Gazebo
    # container; the fleet loop remains headless until GazeboRobotAdapter is
    # wired into FleetAppState — Phase 2 follow-up, docs/simulation.md §5).
    sim_mode: str = "headless"
    ros_domain_id: int = 42
