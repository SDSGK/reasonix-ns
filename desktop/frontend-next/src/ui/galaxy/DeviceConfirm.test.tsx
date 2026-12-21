// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DeviceConfirm, type ConfirmAction } from "./DeviceConfirm"

afterEach(() => cleanup())

const pending: ConfirmAction = {
  projectId: "shyjj/qygl",
  projectName: "qygl",
  action: "restart",
}

describe("DeviceConfirm", () => {
  it("renders nothing when no action is pending", () => {
    const { container } = render(
      <DeviceConfirm pending={null} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it("shows the action, project and audit notice", () => {
    render(<DeviceConfirm pending={pending} onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole("alertdialog")).toBeTruthy()
    expect(screen.getByRole("heading", { name: /确认远程重启/ })).toBeTruthy()
    expect(screen.getByText(/qygl/)).toBeTruthy()
    expect(screen.getByText(/审计日志/)).toBeTruthy()
  })

  it("calls onConfirm with the pending action", () => {
    const onConfirm = vi.fn()
    render(<DeviceConfirm pending={pending} onConfirm={onConfirm} onCancel={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "确认重启" }))
    expect(onConfirm).toHaveBeenCalledWith(pending)
  })

  it("cancels on the cancel button and Escape", () => {
    const onCancel = vi.fn()
    render(<DeviceConfirm pending={pending} onConfirm={vi.fn()} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole("button", { name: "取消" }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    cleanup()

    const onCancel2 = vi.fn()
    render(<DeviceConfirm pending={pending} onConfirm={vi.fn()} onCancel={onCancel2} />)
    fireEvent.keyDown(window, { key: "Escape" })
    expect(onCancel2).toHaveBeenCalledTimes(1)
  })

  it("hides the audit notice when audited is false", () => {
    render(
      <DeviceConfirm pending={pending} onConfirm={vi.fn()} onCancel={vi.fn()} audited={false} />,
    )
    expect(screen.queryByText(/审计日志/)).toBeNull()
  })
})
