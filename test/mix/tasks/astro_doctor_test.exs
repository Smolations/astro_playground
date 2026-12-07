defmodule Mix.Tasks.Astro.DoctorTest do
  # Sync: points the Kernels paths at a temp dir via app env.
  use AstroPlayground.DataCase

  import ExUnit.CaptureIO
  import AstroPlayground.Fixtures
  alias AstroPlayground.Kernels

  @required Enum.filter(Kernels.files(), &Kernels.required?/1)

  setup do
    dir = Path.join(System.tmp_dir!(), "astro_doctor_#{System.unique_integer([:positive])}")
    Application.put_env(:astro_playground, :kernels_paths, kernel_dir: dir)

    on_exit(fn ->
      Application.delete_env(:astro_playground, :kernels_paths)
      File.rm_rf!(dir)
    end)

    %{dir: dir}
  end

  # Fake kernel files: the doctor only checks presence.
  defp put_kernels(files) do
    Enum.each(files, fn f ->
      path = Kernels.dest(f)
      File.mkdir_p!(Path.dirname(path))
      File.write!(path, "fake")
    end)
  end

  defp seed do
    bary = barycenter()
    earth = object()
    texture(earth)
    orbit(bary, earth)
  end

  test "passes with every kernel on disk and a seeded DB" do
    put_kernels(@required)
    seed()

    out = capture_io(fn -> Mix.Tasks.Astro.Doctor.run([]) end)
    assert out =~ "Kernels on disk: #{length(@required)}/#{length(@required)} required present."
    assert out =~ "Database: 2 objects / 1 orbits / 1 textures."
    assert out =~ "all checks passed"
  end

  test "reports every missing kernel in one run" do
    missing = ["spk/satellites/jup365.bsp", "spk/satellites/nep105.bsp", "pck/pck00010.tpc"]
    put_kernels(@required -- missing)
    seed()

    out =
      capture_io(fn ->
        assert_raise Mix.Error, ~r/one or more checks failed/, fn -> Mix.Tasks.Astro.Doctor.run([]) end
      end)

    assert out =~ "Kernels on disk: #{length(@required) - 3}/#{length(@required)} required present."
    assert out |> String.split("\n") |> Enum.count(&(&1 =~ "MISSING:")) == 3
    for f <- missing, do: assert(out =~ f)
  end

  test "flags an unseeded database" do
    put_kernels(@required)

    out =
      capture_io(fn ->
        assert_raise Mix.Error, fn -> Mix.Tasks.Astro.Doctor.run([]) end
      end)

    assert out =~ "Database: 0 objects / 0 orbits / 0 textures."
    assert out =~ "database looks unseeded"
  end
end
