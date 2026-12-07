defmodule Mix.Tasks.Astro.ManifestTest do
  # Runs the real renderability probe (priv/scripts/renderability.py) against
  # the kernels, over a small fixture graph covering each system status.
  use AstroPlayground.DataCase
  use AstroPlayground.SpiceCase

  import ExUnit.CaptureIO
  import AstroPlayground.Fixtures

  setup do
    # ok: a real system with orbital extent.
    earth_bary = barycenter()
    earth = object()
    texture(earth)
    orbit(earth_bary, earth)
    orbit(earth_bary, object(name: "Luna", spice_id: 301, spice_name: "MOON", type: "satellite"))

    # lone: a moonless planet sitting on its own barycenter.
    mercury_bary = barycenter(name: "Mercury Barycenter", spice_id: 1, spice_name: "MERCURY BARYCENTER")
    orbit(mercury_bary, object(name: "Mercury", spice_id: 199, spice_name: "MERCURY"))

    # empty: the only child has no ephemeris.
    broken_bary = barycenter(name: "Neptune Barycenter", spice_id: 8, spice_name: "NEPTUNE BARYCENTER")
    orbit(broken_bary, object(name: "Nobody", spice_id: 999_999, spice_name: "NOBODY", type: "satellite"))

    # ungrouped: not anyone's child.
    sun = object(name: "Sun", spice_id: 10, spice_name: "SUN", type: "star")

    out = Path.join(System.tmp_dir!(), "render_manifest_#{System.unique_integer([:positive])}.json")
    on_exit(fn -> File.rm(out) end)

    %{out: out, earth: earth, sun: sun}
  end

  defp system(manifest, name), do: Enum.find(manifest["systems"], &(&1["barycenter"]["name"] == name))

  test "classifies each system and writes a UI-ready manifest", %{out: out, earth: earth, sun: sun} do
    report = capture_io(fn -> Mix.Tasks.Astro.Manifest.run(["--out", out]) end)
    manifest = out |> File.read!() |> Jason.decode!()

    earth_sys = system(manifest, "Earth Barycenter")
    assert earth_sys["status"] == "ok"
    assert earth_sys["renderable_count"] == 2
    assert earth_sys["primary_id"] == earth.id
    assert earth_sys["max_radius_km"] > 300_000

    earth_body = Enum.find(earth_sys["bodies"], &(&1["name"] == "Earth"))
    assert %{"route" => route, "ephemeris_ok" => true, "has_radii" => true, "has_texture" => true} = earth_body
    assert route == "/planets/#{earth.id}"
    assert earth_sys["barycenter"]["route"] =~ ~r{^/barycenters/\d+$}

    assert system(manifest, "Mercury Barycenter")["status"] == "lone"

    broken = system(manifest, "Neptune Barycenter")
    assert broken["status"] == "empty"
    assert [%{"name" => "Nobody", "ephemeris_ok" => false, "error" => "SPKINSUFFDATA"}] = broken["bodies"]

    assert [%{"name" => "Sun", "route" => sun_route}] = manifest["ungrouped"]
    assert sun_route == "/stars/#{sun.id}"

    assert report =~ "3 systems, 1 not renderable. Written to #{out}."
  end

  test "--check fails when any system is empty (CI gate)", %{out: out} do
    capture_io(fn ->
      assert_raise Mix.Error, ~r/1 system\(s\) not renderable/, fn ->
        Mix.Tasks.Astro.Manifest.run(["--out", out, "--check"])
      end
    end)
  end
end
